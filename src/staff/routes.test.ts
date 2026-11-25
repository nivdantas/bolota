import { expect, test } from "bun:test";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { openStore, type StaffUser } from "../database/databaseInit.js";
import { createStaffAccount } from "./auth.js";
import { createStaffRouter } from "./routes.js";

test("staff permissions gate data, and sign-out revokes every session", async () => {
  const store = openStore({ path: ":memory:" });
  const ownerPassword = "longOwnerPassword";
  const owner = await createStaffAccount(store, {
    name: "Owner", email: "owner@example.com", role: "owner", password: ownerPassword,
  });
  const preview = store.previewImport("id,descricao,preco,estoque\npet,Treats,2.99,1", owner);
  store.applyImport(preview.token, owner);
  const flag = store.addInbox("guest", "flag", "A shopper flagged the answer");

  const app = express();
  app.use(express.json());
  let pubMedCalls = 0;
  app.use("/api/staff", createStaffRouter(store, {
    jwtSecret: "long-test-signing-secret-not-used-by-deployment",
    pubMedSearch: async () => { pubMedCalls++; return []; },
  }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/staff";
    const request = (path: string, { token, method = "GET", body }: { token?: string; method?: string; body?: unknown } = {}) =>
      fetch(base + path, {
        method, body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      });
    const signIn = async (email: string, password: string) => {
      const response = await request("/login", { method: "POST", body: { email, password } });
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      return (await response.json() as { token: string; user: StaffUser });
    };
    await expect(request("/settings")).resolves.toHaveProperty("status", 401);
    const wrongPassword = await request("/login", { method: "POST", body: { email: owner.email, password: "incorrect" } });
    expect(wrongPassword.status).toBe(401);
    const { token, user } = await signIn(owner.email, ownerPassword);
    expect(user).toEqual(owner);
    const auth = { token };
    const create = async (role: "attendant" | "vet") => {
      const email = role + "@example.com";
      const password = "testPass123456-" + role;
      const response = await request("/users", { ...auth, method: "POST", body: { name: role, email, role, password } });
      expect(response.status).toBe(201);
      return (await signIn(email, password)).token;
    };
    const attendant = await create("attendant");
    const vet = await create("vet");
    expect((await request("/products/pet", { token: attendant, method: "PATCH", body: { stock: 2 } })).status).toBe(200);
    expect((await request("/products/pet", { token: attendant, method: "PATCH", body: { species: "Cães" } })).status).toBe(403);
    expect((await request("/products/pet", { token: vet, method: "PATCH", body: { stock: 3 } })).status).toBe(403);
    expect((await request("/pubmed?q=clinic", { token: attendant })).status).toBe(403);
    expect((await request("/pubmed?q=clinic", { token: vet })).status).toBe(200);
    expect(pubMedCalls).toBe(1);
    expect((await request("/inbox/" + flag.id, { token: vet, method: "PATCH", body: { status: "ok" } })).status).toBe(200);
    expect(store.inbox()[0].status).toBe("ok");
    expect((await request("/products.csv", auth)).headers.get("Content-Type")).toContain("text/csv");

    const anotherOwnerToken = (await signIn(owner.email, ownerPassword)).token;
    expect((await request("/logout-all", { ...auth, method: "POST" })).status).toBe(204);
    expect((await request("/me", auth)).status).toBe(401);
    expect((await request("/me", { token: anotherOwnerToken })).status).toBe(401);
    expect((await request("/me", { token: vet })).status).toBe(200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    store.close();
  }
});
