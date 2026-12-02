# FleX Procure — architecture

Contract & procurement intelligence **beside** the FleX EMS
([Eli2604/EMS-project](https://github.com/Eli2604/EMS-project)). It is a stand-alone
repository and deployment: no code in the EMS repository changes. It links to the EMS
in two ways only — the EMS Docker network, and a least-privilege database user.

Documents dropped into a customer's Nextcloud folder are read by a local model (Ollama,
on the NAS) and, where it matters, confirmed by Claude; turned into typed records;
checked against what the EMS measures and what the market is doing; and pushed to the
right people. Everything is also reachable over MCP.

## System context

```mermaid
flowchart LR
  subgraph People
    staff["Staff / customer<br/>drops files"]
    users["Procurement · Commercial ·<br/>Finance · Technical"]
    agent["Claude / MCP client"]
  end

  subgraph NAS["QNAP — Docker"]
    subgraph EMS["EMS stack (project ems, unchanged)"]
      nc["Nextcloud<br/>/Customers/&lt;Customer&gt;/[&lt;Site&gt;/]Inbox"]
      emsdb[("EMS MariaDB<br/>Sites · Assets · site_period_costs ·<br/>SpotPrices · TradingProductPrices ·<br/>SiteEnergyContracts · Notifications")]
      ollama["Ollama<br/>llama3.2 (+ optional vision model)"]
      edge["edge nginx"]
      bell["EMS notification bell"]
    end
    subgraph CT["flex-procure (own compose project, joins ems_default)"]
      worker["procure-worker<br/>poll · ingest · reminders ·<br/>site sync · weekly advice"]
      web["procure (web)<br/>JSON API + UI :3150"]
      mcp["procure-mcp<br/>:3151/mcp"]
      db[("procure-db<br/>MariaDB 11")]
      files[("/data/docs<br/>originals by sha256")]
    end
  end

  claude["Claude API<br/>(escalation / scans)"]
  smtp["SMTP"]

  staff --> nc
  worker -- "WebDAV poll / move" --> nc
  worker -- "text / image, JSON schema" --> ollama
  worker -. "contracts, offers, invoices,<br/>scans, low confidence" .-> claude
  worker --> db & files
  web & mcp --> db
  worker & web -- "procure_ro:<br/>SELECT 7 tables" --> emsdb
  worker -- "INSERT Notifications" --> emsdb
  emsdb --> bell
  worker --> smtp
  users --> web
  users -. "procure.ems.local (optional)" .-> edge -.-> web
  agent -- "Bearer token" --> mcp
```

## Ingest pipeline

```mermaid
sequenceDiagram
  autonumber
  participant NC as Nextcloud Inbox
  participant W as procure-worker
  participant O as Ollama (local)
  participant C as Claude
  participant DB as procure-db
  participant E as EMS DB (procure_ro)
  participant U as Users

  W->>NC: PROPFIND every 2 min
  NC-->>W: new file
  W->>W: sha256 → duplicate? skip
  alt PDF with text layer / text / image (vision model set)
    W->>O: text or image + one JSON schema (format=schema)
    O-->>W: extraction + confidence
  else scanned PDF / image without vision model
    W->>W: local cannot read → escalate
  end
  opt auto mode: failed, invalid, confidence < 0.75, or contract/offer/invoice
    W->>C: native PDF / image + same schema
    C-->>W: extraction (validated with zod)
  end
  W->>DB: Document (+ provider log) and typed record
  alt contract / offer
    W->>W: risk score, obligations (notice, renewal window, offer expiry)
  else invoice
    W->>E: period energy, market indices
    W->>W: line checks: volume, price vs formula, arithmetic, VAT, overlaps, advances
  end
  W->>U: notify by role & preference (mail, in-app, EMS bell)
  W->>NC: MOVE to Archive/<type>/<yyyy> or Review
```

## Components

```mermaid
flowchart TB
  subgraph src
    ingest["ingest/<br/>nextcloud.js · pipeline.js"]
    llm["llm/<br/>extract.js (router) · ollama.js · claude.js · schemas.js"]
    emsA["ems/<br/>client.js · schema.js (pinned contract) · aggregate.js"]
    domain["domain/ (pure, unit-tested)<br/>pricing · offers · risk · obligations ·<br/>invoices · budget · suppliers · recommendations"]
    services["services/<br/>insights.js · verification.js"]
    notify["notify/"]
    web["web/ API + SPA"]
    mcp["mcp/ 13 tools"]
    jobs["jobs/worker.js"]
  end
  jobs --> ingest --> llm
  ingest --> domain
  ingest --> notify
  services --> domain & emsA
  web & mcp --> services
  jobs --> services & emsA & notify
```

## Decisions

### 1. Stand-alone repository, linked to the EMS through the EMS's own MCP
| Option | Verdict |
|---|---|
| Feature branch / module inside the EMS repo | Rejected: couples release cadence, inherits the EMS RBAC/tenant/retention registries for tables that are not about sites, and every EMS deploy (`up --remove-orphans`) would own these containers. |
| **The EMS MCP server, with an EMS token per organisation** | **Chosen (2026-12-02).** The EMS already publishes an MCP (sites, prices, simulations, tariffs). Six tools were added to it as an ordinary EMS feature (EMS branch `feat/mcp-procure-tools`): `get_site_period_costs`, `query_forward_prices`, `list_subcontractors`, `raise_notification`, `create_site`, `add_site_energy_contract`. Every call goes through the EMS's token, role and organisation checks; the token carries exactly `site:read site:write energy:read tender:read notification:write`. `src/ems/mcpClient.js`; boot and every site sync verify the tools exist. |
| Read-only DB user on the EMS MariaDB | **Fallback only** (no `EMS_MCP_TOKEN`). `src/ems/schema.js` pins every table/column; grants SELECT on 8 tables + INSERT on `Notifications`. Couples to the EMS schema and bypasses the EMS's own access control, and it cannot write sites or contracts — which is why MCP replaced it. |

**Writes into the EMS** happen in one place: accepting an offer (or sending a signed
contract) — `src/services/activation.js`. The site is created in the EMS when it is new
(matched on EAN), the energy contract is recorded, the previous open contract for that
utility ends the day before, and the outcome is stored on the contract. The mapping from
extracted price components to the EMS formula (`fixed` / `dynamic` / `variable` / `tou`)
is `src/ems/contractMapping.js`; anything it cannot express is refused with the reason
(e.g. telecom) or noted (e.g. a part-fixed, part-indexed split).

```mermaid
sequenceDiagram
  autonumber
  actor P as Procurement
  participant FP as FleX Procure
  participant M as EMS MCP (org token)
  participant E as EMS
  P->>FP: Accept offer (or "Send to EMS")
  FP->>FP: offer → contract; renewal ends the previous one
  alt site not in the EMS yet
    FP->>M: create_site (name, customer, EAN)
    M->>E: provisionSite — grid node, balancing group, access
  end
  FP->>M: add_site_energy_contract (EUR/MWh, type, dates)
  M->>E: SiteEnergyContracts row; previous ends day before
  FP->>M: raise_notification
  FP-->>P: EMS contract #, notes, or the reason it could not
```

### 2. Ollama and/or Claude for reading documents
`PROCURE_LLM_PROVIDER = auto | ollama | claude` (default `auto`).

| | Ollama (EMS container) | Claude |
|---|---|---|
| Data leaves the NAS | No | Yes (Anthropic API) |
| Cost per document | 0 | per token |
| Reads scanned PDFs / photos | Only with a vision model (not pulled by default; ~3 GB+) | Yes, natively |
| Long formula-heavy contracts | Weak with the 3B `llama3.2` the EMS already runs (3 GB memory cap, one model resident) | Strong |

**Measured 2026-12-02** (dev PC, Docker Desktop CPU, Ollama 0.12.3, `llama3.2`, 6 GB): raw
speed ~3–5 tokens/s. One call with the full all-types schema (11.8 KB) did not finish in
15 min, so the Ollama path reads in **two calls** — classify (<1 KB schema), then only that
type's block (0.7–4.3 KB). Result: an advance-payment letter (PDF) fully correct in 4 min 56 s;
a DIY receipt with vendor/items/total correct in 25 min 54 s but industry wrong and a
spurious warning. Conclusion: local is viable only for short, simple documents and as a
background job; it is not a basis for contracts, offers or invoices on this hardware —
hence they escalate by default. Re-measure on the QNAP before enabling `ollama`-only.

`auto`: local first; escalate to Claude when the local model cannot read the file, the
output fails the schema, confidence < 0.75, or the type is contract/offer/invoice (the
documents that drive money decisions). Every attempt is logged on the document
(`extractionLog`) with the reason for escalation. Without a Claude key, `auto` keeps the
local reading and the confidence threshold sends weak ones to Review. Thresholds and the
always-confirm types are env settings, to be tuned on a real eval set (plan, block 3).

### 3. Why not Actual Budget
The original idea leaned on Actual Budget's
[Balance Forecast report](https://actualbudget.org/docs/experimental/balance-forecast-report).
We reviewed it and do not run the `actualbudget/actual-server` container:

| Need here | Actual Budget |
|---|---|
| Budget in **volume × price** per utility (MWh, m³), hedged volume, price indices | Money only: accounts, transactions, categories, schedules. No quantities, units or prices. |
| Variance explained by weather, usage, market, hedge | Forecast projects balances from **scheduled transactions** or Tracking-Budget plans; no drivers, no explanation. |
| Actuals from the EMS (measured energy), invoices and advances | No connector; would need a custom importer per source. |
| Multi-customer, roles (procurement / finance / …), per-role notifications | One budget file per sync ID; "a budget can be open in one tab at a time"; no organisations or roles. |
| Server-side jobs, API for UI + MCP | "Actual **does not** expose HTTP endpoints"; the Node API (`@actual-app/api`) downloads a local copy of the budget file to work on. |
| Stable feature | The report is marked **experimental** — "we may decide to remove the feature in a future release". Tracking-Budget mode stops at 12 months. |

What we kept from the idea: a monthly view of budget vs. advance vs. actual and a
forward projection (advance revision from YTD run-rate + forecast). If a customer
already uses Actual for their own finances, a one-way **export** of our monthly
actuals/advances as transactions via `@actual-app/api` `importTransactions` is a small,
optional story — Actual as a consumer of our numbers, not as the engine.

### 4. Clause-level contract review: built in, CUAD taxonomy, no extra container
Checked 2026-12-02 for an open-source legal-review service to run beside us:

| Candidate | Licence | Runs as a service | Verdict |
|---|---|---|---|
| [OpenContracts](https://github.com/Open-Source-Legal/OpenContracts) | MIT | Yes — Docker images, GraphQL/REST, an MCP endpoint (v3.1.1) | A full Django/Postgres/Celery annotation platform; clause extraction still means writing your own LLM prompts. Too heavy to run next to a NAS EMS for the value it adds here. Worth revisiting if legal teams need collaborative annotation. |
| [CUAD](https://www.atticusprojectai.org/cuad) (Atticus Project) | CC BY 4.0 | No — a dataset/benchmark (510 English contracts, 41 clause types) | **Taxonomy borrowed**: our `CLAUSE_TYPES` follow its categories (exclusivity, minimum commitment, volume restriction, renewal term, termination for convenience, cap on liability, …) plus energy-specific ones (tolerance band, indexation, price cap/floor). |
| [LexNLP](https://github.com/LexPredict/lexpredict-lexnlp) | AGPL-3.0 (dual) | No — Python library | Inactive since 2023, English-only. Not used. |

So the reader (Claude / Ollama) lists every clause with article, verbatim excerpt and a
summary; `src/domain/clauses.js` scores each 0–10 from the customer's side with a
readable WHY and an ASK, sensitive to the value (±5 % vs ±20 %, 1 vs 6 months). The rule
table is plain data so procurement can review and tune it.

### 5. Chat access from the EMS (Open WebUI + Ollama)
One tool list (`src/mcp/tools.js`) served two ways by `procure-mcp`:
**MCP** (`POST /mcp`) for MCP clients, and an **OpenAPI tool server** (`/openapi.json`,
`POST /tools/<name>`) — the integration Open WebUI has long supported. Both take the
`PROCURE_API_TOKEN` bearer. Registering it in the EMS Open WebUI (DEPLOY.md §5) gives
its chat — on Ollama or any model with tool calling — access to contracts, offers,
invoices, budgets and clause reviews, beside the EMS's own MCP tools.

### 6. Other decisions
| Decision | Why |
|---|---|
| Own compose project on `ems_default` as an **external** network | EMS's deploy runs `up --remove-orphans`; any container in project `ems` it doesn't declare would be deleted. |
| Own MariaDB | Can't break the EMS boot with a schema change; EMS `sync()` never sees these tables. |
| Polling WebDAV, not Nextcloud webhooks | `webhook_listeners` is optional and Nextcloud runs as a Container Station app on the QNAP; a PROPFIND on a few folders every 2 min costs nothing. |
| One model call per document (classify + extract, one schema) | Half the latency/cost of two calls; type-specific blocks are nullable. Same schema for Ollama (`format`) and Claude (`output_config.format`). |
| Prices stored as components (fixed / indexed × coef + adder / fees / %) | Offers are only comparable after pricing each on the same volume and market view. |
| Separate MCP server | The EMS MCP cannot proxy another server; a client connects to both. |
| One image, three roles; only `web` owns schema sync | Three containers syncing at once raced on CREATE INDEX in the first local run. |
