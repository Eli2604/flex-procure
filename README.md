<img src="src/web/public/icon.svg" width="72" alt="FleX Procure icon">

# FleX Procure

Contract & procurement intelligence for the **FleX EMS**
([Eli2604/EMS-project](https://github.com/Eli2604/EMS-project)) — a stand-alone service
that runs beside it on the same NAS. Drop documents into a customer's Nextcloud folder
and they are classified, extracted, registered, risk-scored, checked against EMS
measurements and the market, and routed to the right people: offer comparison, budget
tracking, invoice verification, renewal monitoring, supplier scorecards and procurement
advice — all also available over MCP.

```mermaid
flowchart LR
  drop["Customer folder<br/>(Nextcloud Inbox)"] --> worker["procure-worker"]
  worker -- "local first" --> ollama["Ollama<br/>(EMS container)"]
  worker -. "contracts · offers · invoices ·<br/>scans · low confidence" .-> claude["Claude API"]
  worker --> db[("procure-db")]
  worker & web -- "procure_ro<br/>(read-only + notifications)" --> ems[("EMS database")]
  web["UI + API :3150"] --> db
  mcp["MCP :3151"] --> db
  web --> people["Procurement · Commercial ·<br/>Finance · Technical"]
  ems --> bell["EMS bell"]
```

- **Architecture, decisions, why not Actual Budget:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Plan (go-live runbook + backlog):** [docs/PLAN.md](docs/PLAN.md)
- **Deploy (GitHub, QNAP, EMS link, Ollama):** [docs/DEPLOY.md](docs/DEPLOY.md)
- **Showcase (LinkedIn copy + 2-min video, demo data):** [docs/linkedin-project-showcase.md](docs/linkedin-project-showcase.md) · demo stack: [tools/demo](tools/demo/README.md)

## Link to the EMS

Through the EMS's own MCP server, with an EMS token for one organisation — so the
EMS's roles and organisation boundaries apply to everything this service reads and
writes. It reads sites, measured energy and cost, market prices, subcontractors; it
writes in one place: when procurement **accepts an offer**, the EMS gets the new energy
contract (and the site, if it is new). The six EMS tools this needs live in the EMS repo
(branch `feat/mcp-procure-tools`). A read-only database link remains as a fallback.

## Reading documents: Ollama and/or Claude

`PROCURE_LLM_PROVIDER=auto` (default) reads locally with the EMS Ollama and escalates
to Claude for contracts, offers, invoices, scans, schema failures and low confidence.
`ollama` keeps every document on the NAS; `claude` skips the local model.

Accepted files: PDF, Word `.docx` (converted to text in the app, tables kept row by row), JPG/PNG/WebP photos, TXT/CSV/EML. Old `.doc` is refused with a "save as .docx or PDF" message.

## Run locally

```bash
npm install
npm test                 # unit tests (domain, LLM routing, EMS aggregation, grants)
npm run check            # every module imports; MCP + app build

cp .env.example .env     # fill the change-me values (or copy .env.local)
docker compose -f docker-compose.yml -f docker-compose.local.yml --env-file .env -p flex-procure-local up -d --build
```

Integration tests against the running stack: `test/e2e-pipeline.mjs` (ingest → records →
checks → notifications) and `test/e2e-ems-adapter.mjs` (EMS link as `procure_ro`
against `test/fixtures/ems-fixture.sql`).

## MCP

```json
{ "mcpServers": { "flex-procure": {
    "type": "http", "url": "http://<nas>:3151/mcp",
    "headers": { "Authorization": "Bearer <PROCURE_API_TOKEN>" } } } }
```
