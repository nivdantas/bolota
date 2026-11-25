import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCsv, exportCatalogueCsv, parseCatalogueCsv, productSuggestions } from "./catalogue.js";
import { openStore, type Store } from "./databaseInit.js";

function createOwner(store: Store, email = "owner@example.com") {
  return store.createStaff({ email, name: "Owner", role: "owner", passwordHash: "unused-in-store-tests" });
}
const csv = (rows: string[]) => ["id;descricao;preco;estoque", ...rows].join("\r\n");

test("reads Excel Brazilian CSV and round-trips quoted and spreadsheet-sensitive fields", () => {
  const source = '\uFEFFid;descricao;preco;estoque;receita_obrigatoria\r\n010;"=Nome; ""entre aspas""\ncontinua";1.250,99;12;não\r\n';
  const expected = {
    sku: "010", description: '=Nome; "entre aspas"\ncontinua',
    priceCents: 125099, stock: 12, prescriptionRequired: false,
  };
  const rows = parseCatalogueCsv(source);
  expect(rows).toEqual([expected]);
  const output = exportCatalogueCsv([{
    ...expected, category: null, species: null, activeIngredient: null, weightRange: null, updatedAt: "2025-01-01",
  }]);
  expect(output).toContain("\"'=Nome;");
  expect(parseCatalogueCsv(output)[0]).toMatchObject(expected);
  expect(() => parseCatalogueCsv(csv(["ab;A;1,999;0"]))).toThrow("invalid_csv_price");
  expect(() => parseCatalogueCsv(csv(["ab;A;1,99;0", "ab;B;2,00;1"]))).toThrow("invalid_csv_row");
  expect(decodeCsv(Uint8Array.of(83, 243, 100, 105, 99, 97))).toBe("Sódica");
});

test("migrates existing medicine values to source SKUs and seeds only once", () => {
  const dir = mkdtempSync(join(tmpdir(), "bolota-migration-"));
  try {
    const path = join(dir, "bolota.db");
    const csvPath = join(dir, "products.csv");
    const old = new Database(path);
    old.exec("CREATE TABLE medicines(id INTEGER PRIMARY KEY, description TEXT NOT NULL UNIQUE, price REAL NOT NULL, stock INTEGER NOT NULL)");
    old.query("INSERT INTO medicines VALUES (1, 'Dipirona Sódica', 22.9, 4), (92, 'Produto antigo', 7.49, 5)").run();
    old.close();
    writeFileSync(csvPath, csv(["1001;Dipirona Sódica;5,99;35", "1002;Dipirona outra;2,00;1", "92;Outro produto;1,01;1"]));

    const store = openStore({ path, csvPath });
    expect(store.searchProducts("DIPIRONA sodica")).toEqual([
      expect.objectContaining({ sku: "1001", priceCents: 2290, stock: 4, prescriptionRequired: null }),
    ]);
    expect(store.searchProducts("dipirona")).toHaveLength(2);
    expect(store.getProduct("legacy-92")?.stock).toBe(5);
    expect(store.getProduct("92")?.stock).toBe(1);
    expect(store.getProduct("1")).toBeNull();
    store.close();

    writeFileSync(csvPath, csv(["1001;Dipirona Sódica;9,99;55"]));
    const restarted = openStore({ path, csvPath });
    expect(restarted.searchProducts("dipirona")).toHaveLength(2);
    expect(restarted.getProduct("1001")?.priceCents).toBe(2290);
    restarted.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validates, previews, and applies imports atomically and records exact product quotes", () => {
  const store = openStore({ path: ":memory:" });
  try {
    const owner = createOwner(store);
    const initial = store.previewImport(csv(["ab;Suplemento Canino;9,80;5"]), owner);
    expect(store.getProduct("ab")).toBeNull();
    expect(store.applyImport(initial.token, owner)).toBe(1);
    expect(() => store.applyImport(initial.token, owner)).toThrow("preview_not_found");

    const confirmed = store.updateProduct("ab", { species: "Cães", activeIngredient: "A", weightRange: "1-2kg" }, owner);
    expect(confirmed.species).toBe("Cães");
    expect(store.previewImport(csv(["ab;Suplemento Canino;9,80;5"]), owner).unchanged).toBe(1);
    const pending = store.previewImport(csv(["other;Outra opção;3,40;5", "ab;Suplemento Canino;19,90;15"]), owner);
    expect(pending.changes[1].after.species).toBe("Cães");

    const another = createOwner(store, "other@example.com");
    expect(() => store.applyImport(pending.token, another)).toThrow("preview_not_found");
    store.recordQuote("guest", confirmed);
    store.updateProduct("ab", { stock: 0 }, owner);
    expect(() => store.applyImport(pending.token, owner)).toThrow("preview_stale");
    expect(store.getProduct("other")).toBeNull();
    expect(store.getProduct("ab")?.stock).toBe(0);
    expect(store.auditEntries().find((entry) => entry.action === "product.quote")?.details).toEqual({ product: confirmed });
    expect(store.alternatives("ab")).toEqual([]);

    const imported = store.previewImport(csv(["other;Outra opção;3,40;5", "wrong;Outra opção receituário;3,40;5"]), owner);
    store.applyImport(imported.token, owner);
    store.updateProduct("other", { species: "Cães", activeIngredient: "A", weightRange: "1-2kg" }, owner);
    store.updateProduct("wrong", { species: "Cães", activeIngredient: "A", weightRange: "1.2kg" }, owner);
    expect(store.alternatives("ab").map((product) => product.sku)).toEqual(["other"]);
    expect(productSuggestions("Suplemento Canino")).toMatchObject({ species: "Cães", category: "Suplemento" });
  } finally {
    store.close();
  }
});

test("joins honest store hours with São Paulo time and deletes retained session data", () => {
  const store = openStore({ path: ":memory:" });
  try {
    expect(store.shopInfo().openNow).toBeNull();
    const owner = createOwner(store);
    const settings = { ...store.settings(), retentionDays: 1, hours: { "1": [{ open: "09:00", close: "17:00" }] }, holidays: ["2026-11-30"] };
    store.updateSettings(settings, owner);
    expect(store.shopInfo(new Date("2026-11-23T12:00:00Z")).openNow).toBe(true);
    expect(store.shopInfo(new Date("2026-11-23T20:00:00Z")).openNow).toBe(false);
    expect(store.shopInfo(new Date("2026-11-30T12:00:00Z")).openNow).toBe(false);

    store.addInbox("guest1", "handoff", "Shopping enquiry");
    const flag = store.addInbox("guest2", "flag", "Flagged answer");
    store.reviewInbox(flag.id, "problem", owner);
    store.recordUnmatched("guest1", "Produto indisponível");
    store.recordUnmatched("guest2", "Produto indisponivel");
    store.recordHelpful("guest2", "msg1");
    store.recordHelpful("guest2", "msg1");
    expect(store.counts().unmatched).toEqual([expect.objectContaining({ count: 2 })]);
    expect(store.counts().counts.helpful).toBe(1);
    store.deleteSession("guest2");
    expect(store.counts().counts).toMatchObject({ flags: 0, handoffs: 1, helpful: 0, unmatched: 1 });
    expect(store.auditEntries().some((entry) => entry.action === "inbox.review")).toBe(false);
    store.prune(new Date(Date.now() + 2 * 86_400_000));
    expect(store.counts().counts).toMatchObject({ flags: 0, handoffs: 0, helpful: 0, unmatched: 0 });
    expect(store.auditEntries().some((entry) => entry.action === "settings.update")).toBe(true);
  } finally {
    store.close();
  }
});
