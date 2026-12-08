# Bolota AI

A demo chat assistant for pet shops and vet pharmacies: Gemini 2.5 Flash reads medication prices and stock from a SQLite catalogue through function calling, so those numbers come from the shop's data, not from the model.

## Features

- Chat in Portuguese about the shop's medications.
- Gemini function calling with two tools:
  - `get_drug_stock_price` finds a product by name in SQLite and returns its price and stock.
  - `search_scientific_articles` searches PubMed and returns up to 3 veterinary articles with title, authors, date and link.
- When Gemini asks for several tools in one turn, the API runs each one and sends all results back together.
- The system prompt asks for replies in Brazilian Portuguese and for a veterinary prescription warning whenever a price or stock is given.
- The catalogue is loaded from `dados_produtos.csv` (7 sample products) on first start.
- React chat UI that renders replies as Markdown.

## Tech stack

- **API:** Node.js, Express 4, TypeScript run with tsx (no build step), `@google/generative-ai` 0.24, axios
- **Data:** SQLite through better-sqlite3 9, loaded with csv-parser
- **Model:** `gemini-2.5-flash`
- **Web:** React 19, Vite 7, TypeScript, Tailwind CSS 4, react-markdown
- **Tooling:** Bun, Docker Compose

## How it works

```mermaid
sequenceDiagram
    participant W as Web chat
    participant A as Express API
    participant G as Gemini 2.5 Flash
    participant S as SQLite
    participant P as PubMed
    W->>A: POST /api/webhook with the message
    A->>G: message, system prompt and tool declarations
    G-->>A: function call
    alt get_drug_stock_price
        A->>S: find product by name
        S-->>A: price and stock
    else search_scientific_articles
        A->>P: esearch and esummary
        P-->>A: up to 3 articles
    end
    A->>G: tool results
    G-->>A: reply text
    A-->>W: reply, shown as Markdown
```

The API has one route. `POST /api/webhook` takes `{ "message": "..." }` and returns `{ "reply": "..." }`. If Gemini answers without calling a tool, the API returns that text directly. The flow is in `src/controllers/chatController.ts`. The tools use `src/services/databaseService.ts` and `src/services/pubMedService.ts`.

## Example questions (manual checks)

The expected results come from the code and `dados_produtos.csv`. Gemini decides which tool to call, so check these by hand. They are not automated tests.

| Question | Tool that should run | The reply should contain |
| --- | --- | --- |
| Oi, quem é você? | none | An introduction as Bolota, in Portuguese |
| Quanto custa o Apoquel? | `get_drug_stock_price` | Apoquel 5.4mg, price 112.00, 30 in stock |
| Tem Simparic em estoque? | `get_drug_stock_price` | Out of stock (0 units), price 95.50 |
| Quanto custam a Dipirona e o Bravecto? | `get_drug_stock_price`, twice | Dipirona 12.90 with 200 in stock, Bravecto 180.00 with 12 in stock |
| Vocês têm Ivermectina? | `get_drug_stock_price` | That it is not in the catalogue (the tool returns "Medicamento não encontrado") |
| Existem estudos sobre Apoquel em cães? | `search_scientific_articles` | Up to 3 PubMed articles with links |

Replies that give a price or stock should also say that the medication needs a veterinary prescription.

## Limitations

- No memory between messages. Each request starts a new Gemini chat, and the web app sends only the latest message.
- One round of tool calls per message. If Gemini asks for another tool after seeing the results, that call is not run and the API returns an empty reply.
- Product lookup is a substring match (`LIKE '%name%'`) that returns the first hit. Accents must match: "hipoalergenico" does not find "Shampoo Hipoalergênico 500ml".
- The CSV is loaded only into an empty database. After editing `dados_produtos.csv`, delete the `data/` folder and restart the API.
- No authentication or rate limiting. CORS allows any origin, and the server logs every message and SQL statement.
- The web app calls `http://localhost:3000/api/webhook`, hard-coded in `bolota-web/src/App.tsx`. The `VITE_API_URL` set in `docker-compose.yml` is not read.
- No automated tests.

> Demo project with sample data. Bolota's replies are not veterinary advice.

## Run locally

You need a Gemini API key from Google AI Studio. Put it in a `.env` file in the repo root:

```sh
cp .env.example .env
# then set GEMINI_API_KEY in .env
```

`GEMINI_API_KEY` is the only environment variable the code reads. The API starts without it, but chat replies need it. The API port is fixed at 3000 in `src/index.ts`.

### With Docker Compose

```sh
docker compose up --build
```

Open http://localhost:5173. The API runs on http://localhost:3000.

### Without Docker

You need Bun (tested with 1.4.5) and Node.js 20.19+ or 22.12+, because tsx and Vite run on Node.

```sh
bun install
bun run dev    # API on http://localhost:3000, restarts on file changes
```

In a second terminal:

```sh
cd bolota-web
bun install
bun run dev    # web app on http://localhost:5173
```

`bun run start` runs the API without watching files. On first start the API creates `data/medication.db` and loads the CSV into it.

## Em português

Bolota AI é um assistente de atendimento para pet shops e farmácias veterinárias, feito como projeto de demonstração. O cliente pergunta no chat o preço e o estoque de medicamentos, e o Gemini 2.5 Flash consulta um catálogo SQLite (ou busca artigos no PubMed) por function calling.
Para rodar, copie `.env.example` para `.env`, preencha `GEMINI_API_KEY` e execute `docker compose up --build`. Depois abra http://localhost:5173.
Sem Docker, rode `bun install` e `bun run dev` na raiz e, em outro terminal, os mesmos comandos dentro de `bolota-web`.
As respostas não substituem a orientação de um veterinário.
