import { Database, type SQLQueryBindings } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  catalogueKey, decodeCsv, emptyMetadata, InputError, parseCatalogueCsv, productFields, type CsvProduct, type Product,
} from "./catalogue.js";
import { migrate } from "./migrations.js";
import { defaultSettings, openNow, shopSettings, type ShopInfo, type ShopSettings } from "./shop.js";

export type { Product } from "./catalogue.js";
export type { ShopInfo, ShopSettings } from "./shop.js";

export const staffRoles = ["owner", "attendant", "vet"] as const;
export type StaffRole = typeof staffRoles[number];
export interface StaffUser { id: number; email: string; name: string; role: StaffRole }
export interface StaffCredentials extends StaffUser { passwordHash: string; tokenVersion: number }

export type InboxKind = "handoff" | "emergency" | "flag";
export type InboxStatus = "pending" | "ok" | "problem";
export interface InboxItem {
  id: number;
  kind: InboxKind;
  summary: string;
  status: InboxStatus;
  createdAt: string;
  reviewedAt: string | null;
}

interface AuditEntry {
  id: number;
  actor: string;
  action: string;
  subject: string;
  details: unknown;
  createdAt: string;
}

interface CatalogueChange { sku: string; before: Product | null; after: Product }

type ProductRow = Omit<Product, "prescriptionRequired"> & { prescriptionRequired: 0 | 1 | null };
type AuditRow = Omit<AuditEntry, "details"> & { details: string };

const productColumns = `
  sku, description, price_cents AS priceCents, stock, category, species,
  weight_range AS weightRange, prescription_required AS prescriptionRequired,
  active_ingredient AS activeIngredient, updated_at AS updatedAt
`;
const userColumns = "id, email, name, role";
const inboxColumns = "id, kind, summary, status, created_at AS createdAt, reviewed_at AS reviewedAt";

const newProduct = (source: CsvProduct): Product => ({
  ...emptyMetadata, ...source, updatedAt: new Date().toISOString(),
});

function readProduct(row: ProductRow): Product {
  return {
    ...row,
    prescriptionRequired: row.prescriptionRequired === null ? null : row.prescriptionRequired === 1,
  };
}

function equivalent(before: Product | null, after: Product | null) {
  if (!before || !after) return before === after;
  return (Object.keys(before) as (keyof Product)[]).every((key) => key === "updatedAt" || before[key] === after[key]);
}

function time(now = new Date()): string {
  return now.toISOString();
}
const DAY_MS = 86_400_000;
const IMPORT_TTL_MS = 15 * 60_000;

export class Store {
  constructor(readonly db: Database) {}

  close() {
    this.db.close();
  }

  transaction<T>(operation: () => T): T {
    return this.db.transaction(operation).immediate();
  }

  populate(csvPath?: string) {
    const seed = csvPath ? parseCatalogueCsv(decodeCsv(readFileSync(csvPath))) : [];
    const legacyExists = this.db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'medicines'").get();
    const legacy = legacyExists ?
      this.db.query<{ id: number; description: string; price: number; stock: number }, []>(
        "SELECT id, description, price, stock FROM medicines ORDER BY id",
      ).all() : [];
    const seedsByDescription = new Map(seed.map((row) => [row.description.trim(), row]));
    const reservedSkus = new Set(seed.map((row) => row.sku));
    const restoredSkus = new Set<string>();

    for (const row of legacy) {
      const seedProduct = seedsByDescription.get(row.description.trim());
      let sku = seedProduct?.sku ?? String(row.id);
      if (!seedProduct) {
        if (reservedSkus.has(sku)) sku = "legacy-" + row.id;
        while (reservedSkus.has(sku) || restoredSkus.has(sku)) sku = "legacy-" + sku;
      }
      const restored = newProduct({
        ...seedProduct, sku, description: row.description.trim(), priceCents: Math.round(row.price * 100), stock: row.stock,
      });
      productFields(restored);
      this.writeProduct(restored);
      restoredSkus.add(sku);
    }
    for (const row of seed) {
      if (!restoredSkus.has(row.sku)) this.writeProduct(newProduct(row));
    }
    this.db.query("INSERT INTO shop_settings (id, contents) VALUES (1, ?)").run(JSON.stringify(defaultSettings));
  }

  private writeProduct(product: Product) {
    const key = catalogueKey([
      product.sku, product.description, product.category, product.species, product.weightRange, product.activeIngredient,
    ].join(" "));
    this.db.query(`
      INSERT INTO products
        (sku, description, search_key, price_cents, stock, category, species,
         weight_range, prescription_required, active_ingredient, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(sku) DO UPDATE SET
        description=excluded.description, search_key=excluded.search_key,
        price_cents=excluded.price_cents, stock=excluded.stock, category=excluded.category, species=excluded.species,
        weight_range=excluded.weight_range, prescription_required=excluded.prescription_required,
        active_ingredient=excluded.active_ingredient, updated_at=excluded.updated_at
    `).run(
      product.sku, product.description, key, product.priceCents, product.stock, product.category, product.species,
      product.weightRange, product.prescriptionRequired === null ? null : Number(product.prescriptionRequired),
      product.activeIngredient, product.updatedAt,
    );
  }

  getProduct(sku: string): Product | null {
    const row = this.db.query<ProductRow, [string]>(
      `SELECT ${productColumns} FROM products WHERE sku = ?`,
    ).get(sku);
    return row ? readProduct(row) : null;
  }

  searchProducts(query: string): Product[] {
    const key = catalogueKey(query);
    if (query.trim() && !key) return [];
    const terms = key ? key.split(" ") : [];
    const where = terms.length ? " WHERE " + terms.map(() => "instr(search_key, ?) > 0").join(" AND ") : "";
    return this.db.query<ProductRow, string[]>(
      `SELECT ${productColumns} FROM products${where} ORDER BY search_key, sku`,
    ).all(...terms).map(readProduct);
  }

  alternatives(sku: string): Product[] {
    const product = this.getProduct(sku);
    if (!product || product.stock !== 0) return [];
    const { activeIngredient, species, weightRange } = product;
    if (!activeIngredient || !species || !weightRange) return [];
    const comparisonKey = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
    const target = [activeIngredient, species, weightRange].map(comparisonKey);
    if (!target.every(Boolean)) return [];
    return this.db.query<ProductRow, [string]>(`
      SELECT ${productColumns} FROM products
      WHERE sku != ? AND stock > 0 AND active_ingredient IS NOT NULL AND species IS NOT NULL AND weight_range IS NOT NULL
      ORDER BY sku
    `).all(sku).map(readProduct).filter((candidate) => [
      candidate.activeIngredient, candidate.species, candidate.weightRange,
    ].every((field, index) => field !== null && comparisonKey(field) === target[index]));
  }

  updateProduct(sku: string, changes: Record<string, unknown>, actor: StaffUser): Product {
    return this.transaction(() => {
      const before = this.getProduct(sku);
      if (!before) throw new InputError("product_not_found", 404);
      const after: Product = { sku, ...productFields({ ...before, ...changes }), updatedAt: time() };
      if (equivalent(before, after)) return before;
      this.writeProduct(after);
      this.audit(actor.email, "product.update", sku, { before, after });
      return after;
    });
  }

  previewImport(csv: string, actor: StaffUser): { changes: CatalogueChange[]; unchanged: number; token: string } {
    const parsed = parseCatalogueCsv(csv);
    return this.transaction(() => {
      const changes: CatalogueChange[] = [];
      for (const row of parsed) {
        const before = this.getProduct(row.sku);
        // Treat a renamed SKU as a fresh description unless the import explicitly confirms its metadata.
        const existing = before?.description === row.description ? before : null;
        const after = { ...newProduct(row), ...productFields({ ...emptyMetadata, ...existing, ...row }) };
        if (!equivalent(before, after)) changes.push({ sku: row.sku, before, after });
      }
      const token = randomUUID();
      const now = Date.now();
      this.db.query("DELETE FROM catalogue_previews WHERE expires_at <= ?").run(time(new Date(now)));
      // Keep only the most recent preview per staff account.
      this.db.query("DELETE FROM catalogue_previews WHERE user_id = ?").run(actor.id);
      this.db.query("INSERT INTO catalogue_previews (token, user_id, changes, expires_at) VALUES (?, ?, ?, ?)")
        .run(token, actor.id, JSON.stringify(changes), time(new Date(now + IMPORT_TTL_MS)));
      return { token, changes, unchanged: parsed.length - changes.length };
    });
  }

  applyImport(token: string, actor: StaffUser): number {
    return this.transaction(() => {
      const stamp = time();
      const preview = this.db.query<{ changes: string }, [string, number, string]>(
        "SELECT changes FROM catalogue_previews WHERE token = ? AND user_id = ? AND expires_at > ?",
      ).get(token, actor.id, stamp);
      if (!preview) throw new InputError("preview_not_found", 404);
      const changes = JSON.parse(preview.changes) as CatalogueChange[];
      for (const change of changes) {
        const current = this.getProduct(change.sku);
        if (!equivalent(current, change.before) || current?.updatedAt !== change.before?.updatedAt) {
          throw new InputError("preview_stale", 409);
        }
        const after = { ...change.after, updatedAt: stamp };
        this.writeProduct(after);
        this.audit(actor.email, "product.import", change.sku, { before: current, after });
      }
      this.db.query("DELETE FROM catalogue_previews WHERE token = ?").run(token);
      return changes.length;
    });
  }

  settings(): ShopSettings {
    const row = this.db.query<{ contents: string }, []>("SELECT contents FROM shop_settings WHERE id = 1").get()!;
    return JSON.parse(row.contents) as ShopSettings;
  }

  updateSettings(source: unknown, actor: StaffUser): ShopSettings {
    const after = shopSettings(source);
    return this.transaction(() => {
      const before = this.settings();
      this.db.query("UPDATE shop_settings SET contents = ? WHERE id = 1").run(JSON.stringify(after));
      this.audit(actor.email, "settings.update", "shop", { before, after });
      this.prune();
      return after;
    });
  }

  shopInfo(now = new Date()): ShopInfo {
    const settings = this.settings();
    return { ...settings, openNow: openNow(settings, now) };
  }

  users(): StaffUser[] {
    return this.db.query<StaffUser, []>(`SELECT ${userColumns} FROM staff_users ORDER BY id`).all();
  }

  staffByEmail(email: string): StaffCredentials | null {
    return this.db.query<StaffCredentials, [string]>(`
      SELECT ${userColumns}, password_hash AS passwordHash, token_version AS tokenVersion FROM staff_users WHERE email = ?
    `).get(email);
  }

  staffById(id: number): (StaffUser & { tokenVersion: number }) | null {
    return this.db.query<StaffUser & { tokenVersion: number }, [number]>(`
      SELECT ${userColumns}, token_version AS tokenVersion FROM staff_users WHERE id = ?
    `).get(id);
  }

  createStaff(input: Omit<StaffUser, "id"> & { passwordHash: string }, actor?: StaffUser): StaffUser {
    return this.transaction(() => {
      if (this.staffByEmail(input.email)) throw new InputError("email_taken", 409);
      const user = this.db.query<StaffUser, [string, string, StaffRole, string]>(`
        INSERT INTO staff_users (email, name, role, password_hash) VALUES (?, ?, ?, ?)
        RETURNING ${userColumns}
      `).get(input.email, input.name, input.role, input.passwordHash)!;
      this.audit(actor?.email ?? "cli", "staff.create", user.email, { role: user.role });
      return user;
    });
  }

  revokeStaffTokens(actor: StaffUser) {
    this.transaction(() => {
      this.db.query("UPDATE staff_users SET token_version = token_version + 1 WHERE id = ?").run(actor.id);
      this.db.query("DELETE FROM catalogue_previews WHERE user_id = ?").run(actor.id);
    });
  }

  addInbox(sessionId: string, kind: InboxKind, summary: string): InboxItem {
    return this.db.query<InboxItem, [string, InboxKind, string, string]>(`
      INSERT INTO staff_inbox (session_id, kind, summary, created_at) VALUES (?, ?, ?, ?)
      RETURNING ${inboxColumns}
    `).get(sessionId, kind, summary.trim().slice(0, 1500), time())!;
  }

  inbox(): InboxItem[] {
    return this.db.query<InboxItem, []>(
      `SELECT ${inboxColumns} FROM staff_inbox ORDER BY status != 'pending', id DESC LIMIT 250`,
    ).all();
  }

  reviewInbox(id: number, status: Exclude<InboxStatus, "pending">, actor: StaffUser): InboxItem {
    return this.transaction(() => {
      const before = this.db.query<InboxItem & { sessionId: string }, [number]>(
        `SELECT ${inboxColumns}, session_id AS sessionId FROM staff_inbox WHERE id = ?`,
      ).get(id);
      if (!before) throw new InputError("inbox_not_found", 404);
      const item = this.db.query<InboxItem, [string, string, number]>(`
        UPDATE staff_inbox SET status = ?, reviewed_at = ? WHERE id = ? RETURNING ${inboxColumns}
      `).get(status, time(), id)!;
      this.audit(actor.email, "inbox.review", String(id), { before: before.status, after: status }, before.sessionId);
      return item;
    });
  }

  private audit(actor: string, action: string, subject: string, details: unknown, sessionId: string | null = null) {
    this.db.query("INSERT INTO audit (actor, action, subject, details, created_at, session_id) VALUES (?, ?, ?, ?, ?, ?)")
      .run(actor, action, subject, JSON.stringify(details), time(), sessionId);
  }

  auditEntries(): AuditEntry[] {
    return this.db.query<AuditRow, []>(`
      SELECT id, actor, action, subject, details, created_at AS createdAt FROM audit ORDER BY id DESC LIMIT 250
    `).all().map((row) => ({ ...row, details: JSON.parse(row.details) }));
  }

  recordQuote(sessionId: string, product: Product) {
    this.audit("customer", "product.quote", product.sku, { product }, sessionId);
  }

  recordUnmatched(sessionId: string, query: string) {
    const text = query.trim().slice(0, 200);
    const key = catalogueKey(text);
    if (!key) return;
    this.db.query("INSERT INTO unmatched_queries (session_id, query, search_key, created_at) VALUES (?, ?, ?, ?)")
      .run(sessionId, text, key, time());
  }

  recordHelpful(sessionId: string, messageId: string) {
    this.db.query("INSERT OR IGNORE INTO helpful_feedback (session_id, message_id, created_at) VALUES (?, ?, ?)")
      .run(sessionId, messageId, time());
  }

  counts() {
    type Counts = Record<"products" | "outOfStock" | "handoffs" | "emergencies" | "flags" | "unmatched" | "helpful", number>;
    const counts = this.db.query<Counts, []>(`
      SELECT
        (SELECT count(*) FROM products) AS products,
        (SELECT count(*) FROM products WHERE stock = 0) AS outOfStock,
        (SELECT count(*) FROM staff_inbox WHERE kind = 'handoff') AS handoffs,
        (SELECT count(*) FROM staff_inbox WHERE kind = 'emergency') AS emergencies,
        (SELECT count(*) FROM staff_inbox WHERE kind = 'flag') AS flags,
        (SELECT count(*) FROM unmatched_queries) AS unmatched,
        (SELECT count(*) FROM helpful_feedback) AS helpful
    `).get()!;
    const unmatched = this.db.query<{ query: string; count: number; lastSeen: string }, []>(`
      SELECT min(query) AS query, count(*) AS count, max(created_at) AS lastSeen FROM unmatched_queries
      GROUP BY search_key ORDER BY count DESC, lastSeen DESC LIMIT 250
    `).all();
    return { counts, unmatched };
  }

  private deleteConversationRows(filter: "session_id = ?" | "created_at < ?", value: SQLQueryBindings) {
    this.transaction(() => {
      this.db.query(`DELETE FROM staff_inbox WHERE ${filter}`).run(value);
      this.db.query(`DELETE FROM unmatched_queries WHERE ${filter}`).run(value);
      this.db.query(`DELETE FROM helpful_feedback WHERE ${filter}`).run(value);
      this.db.query(`DELETE FROM audit WHERE session_id IS NOT NULL AND ${filter}`).run(value);
    });
  }

  deleteSession(sessionId: string) {
    this.deleteConversationRows("session_id = ?", sessionId);
  }

  prune(now = new Date()) {
    const cutoff = time(new Date(now.valueOf() - this.settings().retentionDays * DAY_MS));
    this.deleteConversationRows("created_at < ?", cutoff);
    this.db.query("DELETE FROM catalogue_previews WHERE expires_at <= ?").run(time(now));
  }
}

export interface StoreOptions { path?: string; csvPath?: string }

export function openStore({ path = "data/medication.db", csvPath }: StoreOptions = {}): Store {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON");
    if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
    const store = new Store(db);
    migrate(db, () => store.populate(csvPath));
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}
