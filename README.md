# Bolota

Bolota is a bilingual customer-service app for Brazilian veterinary shops. Customers can check catalogue prices, stock, and shop hours, or send a handoff to the shop. Staff manage the catalogue and review customer-service records at `/staff`.

## Run locally

Use Bun 1.4.5 or later. Install both lockfiles from the repo root.

```sh
bun install --frozen-lockfile
(cd bolota-web && bun install --frozen-lockfile)
cp .env.example .env
bun run dev
```

Open a second terminal in the repo and run `bun run web:dev`. Open [localhost:5173](http://localhost:5173). Try **Qual é o preço do Bravecto?** to see a catalogue card or switch to English and ask **What are the shop hours?**.

An empty `GEMINI_API_KEY` enables local catalogue and shop lookups. Set the key in `.env` to try Gemini. `GEMINI_MODEL` overrides the default model. The original `POST /api/webhook` endpoint accepts a message alone for a stateless local lookup. Send `consent: true` on the first web chat message to receive a session ID for follow-ups and enable Gemini when configured.

### Staff setup

```sh
bun run staff:create owner@example.com "Shop Owner" owner
```

Enter a password of at least 12 characters when prompted. Sign in at [localhost:5173/staff](http://localhost:5173/staff). The owner can add attendants and veterinary staff, enter the shop's hours and holidays, set WhatsApp and the emergency referral, and supply the shop's privacy text in both languages. The staff interface includes an inbox, real counts, and audit history. PubMed search is available to owners and veterinary staff.

The app seeds `dados_produtos.csv` into SQLite on a new database. Existing `data/medication.db` files are migrated in place while keeping existing prices and stock. Later catalogue changes use the staff CSV preview and apply flow. Staff must confirm suggested product metadata before it can drive catalogue alternatives.

## Data and deployment

- Chat context is held in server memory and expires after inactivity or a server restart. The browser renders the transcript for the current page and keeps the anonymous session ID for deletion within that tab.
- Feedback, catalogue quotes, unmatched searches, and staff escalation records expire according to the shop's retention setting. Customers can delete the records linked to sessions in the current tab. Review the shop's privacy text and emergency referral before serving customers.
- On iOS, open the app in Safari and choose **Share → Add to Home Screen**. The app needs an active server connection.
- In production, configure `GEMINI_API_KEY`, a long random `JWT_SECRET` (at least 32 characters), and the exact public origins in `ALLOWED_ORIGINS`. Use HTTPS and set `TRUST_PROXY_HOPS` to match the deployment. Compose already sets it for its internal proxy.
- `docker compose up --build` serves the production build on port 5173. Compose stores SQLite in the `bolota-data` volume. Use `docker compose exec api bun run staff:create owner@example.com "Shop Owner" owner` to create the first account inside that volume. If upgrading a previous bind-mounted deployment, seed the new volume from a backed-up copy of the existing database before first start.

## Checks

```sh
bun run --bun typecheck
bun test
bun run eval:safety
bun run web:build
(cd bolota-web && bun run --bun lint)
```

The Gemini tests use a mock. They cover tool calls, timeouts, consent, medical refusal, and emergency routing without an API key.
