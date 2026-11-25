import { Router, type ErrorRequestHandler, type Response } from "express";
import { cleanText, exportCatalogueCsv, InputError, productSuggestions, record, type Product } from "../database/catalogue.js";
import type { StaffUser, Store } from "../database/databaseInit.js";
import { searchPubMed } from "../services/pubMedService.js";
import { createStaffAccount, permit, requireStaff, signIn } from "./auth.js";

interface StaffRouterOptions {
  jwtSecret: string;
  pubMedSearch?: typeof searchPubMed;
}

const staff = (res: Response) => res.locals.staff as StaffUser;
const withSuggestions = (product: Product) => ({ ...product, suggestions: productSuggestions(product.description) });
const owner = permit("owner");
const ownerOrVet = permit("owner", "vet");
const catalogueEditor = permit("owner", "attendant");

const inputErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof InputError)) {
    next(error);
    return;
  }
  res.status(error.status).json({ code: error.code, error: error.code });
};

export function createStaffRouter(store: Store, options: StaffRouterOptions): Router {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.post("/login", async (req, res) => {
    res.json(await signIn(store, req.body, options.jwtSecret));
  });
  router.use(requireStaff(store, options.jwtSecret));
  router.get("/me", (_req, res) => res.json({ user: staff(res) }));
  router.post("/logout-all", (_req, res) => {
    store.revokeStaffTokens(staff(res));
    res.sendStatus(204);
  });

  router.get("/users", owner, (_req, res) => res.json({ users: store.users() }));
  router.post("/users", owner, async (req, res) => {
    const user = await createStaffAccount(store, req.body, staff(res));
    res.status(201).json({ user });
  });

  router.get("/products", (req, res) => {
    const query = req.query.q === undefined ? "" : cleanText(req.query.q, 200);
    res.json({ products: store.searchProducts(query).map(withSuggestions) });
  });
  router.get("/products.csv", owner, (_req, res) => {
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.attachment("bolota-catalogo.csv").send(exportCatalogueCsv(store.searchProducts("")));
  });
  router.patch("/products/:sku", catalogueEditor, (req, res) => {
    const changes = record(req.body);
    const actor = staff(res);
    if (actor.role !== "owner" && Object.keys(changes).some((field) => !["priceCents", "stock"].includes(field))) {
      throw new InputError("forbidden", 403);
    }
    const product = store.updateProduct(cleanText(req.params.sku, 64), changes, actor);
    res.json({ product: withSuggestions(product) });
  });
  router.post("/imports/preview", owner, (req, res) => {
    const { csv } = record(req.body);
    if (typeof csv !== "string") throw new InputError("invalid_csv");
    res.json(store.previewImport(csv, staff(res)));
  });
  router.post("/imports/apply", owner, (req, res) => {
    const token = cleanText(record(req.body).token, 36);
    res.json({ updated: store.applyImport(token, staff(res)) });
  });

  router.get("/settings", owner, (_req, res) => res.json({ settings: store.settings() }));
  router.put("/settings", owner, (req, res) => {
    res.json({ settings: store.updateSettings(record(req.body).settings, staff(res)) });
  });

  router.get("/inbox", (_req, res) => res.json({ items: store.inbox() }));
  router.patch("/inbox/:id", ownerOrVet, (req, res) => {
    const id = Number(req.params.id);
    const status = record(req.body).status;
    if (!Number.isSafeInteger(id) || id < 1 || (status !== "ok" && status !== "problem")) {
      throw new InputError("invalid_review");
    }
    res.json({ item: store.reviewInbox(id, status, staff(res)) });
  });

  router.get("/counts", (_req, res) => res.json(store.counts()));
  router.get("/audit", owner, (_req, res) => res.json({ entries: store.auditEntries() }));
  router.get("/pubmed", ownerOrVet, async (req, res) => {
    const query = cleanText(req.query.q, 180);
    if (!query) throw new InputError("invalid_query");
    try {
      const articles = await (options.pubMedSearch ?? searchPubMed)(query);
      res.json({ articles });
    } catch {
      throw new InputError("pubmed_unavailable", 502);
    }
  });
  router.use(inputErrors);
  return router;
}
