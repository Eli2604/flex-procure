# EMS Contracts — architecture

Contract & procurement intelligence beside the FleX EMS. Documents dropped into a
customer's Nextcloud folder are classified and extracted by Claude, turned into typed
records, checked against what the EMS measures and what the market is doing, and
pushed to the right people. Everything is also reachable over MCP.

```mermaid
flowchart LR
  subgraph People
    staff["Staff / customer<br/>drops files"]
    users["Procurement · Commercial ·<br/>Finance · Technical"]
    agent["Claude / MCP client"]
  end

  subgraph NC["Nextcloud (EMS stack)"]
    inbox["/Customers/&lt;Customer&gt;/[&lt;Site&gt;/]Inbox"]
    archive["…/Archive/&lt;type&gt;/&lt;yyyy&gt;"]
    review["…/Review"]
  end

  subgraph CT["ems-contracts (compose project, joins ems_default)"]
    worker["contracts-worker<br/>poll · ingest · reminders ·<br/>site sync · weekly advice"]
    web["contracts (web)<br/>JSON API + SPA :3150"]
    mcp["contracts-mcp<br/>Streamable HTTP :3151/mcp"]
    db[("contracts-db<br/>MariaDB 11")]
    files[("/data/docs<br/>originals by sha256")]
    subgraph Domain["domain (pure, unit-tested)"]
      pricing["pricing<br/>formula → €/MWh"]
      offers["offer comparison<br/>price · risk · service"]
      risk["risk scoring"]
      oblig["obligations &<br/>renewal timeframe"]
      inv["invoice verification"]
      budget["budget variance<br/>weather · usage · market · hedge"]
      supp["supplier scorecards"]
      rec["procurement advice"]
    end
  end

  claude["Claude API<br/>classify + extract<br/>(structured output)"]

  subgraph EMS["EMS stack (project ems)"]
    api["api :3141<br/>/api/contracts-bridge/v1"]
    emsdb[("EMS MariaDB<br/>SitePeriodCost · SpotPrice ·<br/>TradingProductPrice · Sites")]
    bell["EMS notification bell"]
    edge["edge nginx<br/>contracts.ems.local"]
  end

  smtp["SMTP"]

  staff --> inbox
  worker -- "WebDAV PROPFIND/GET/MOVE" --> inbox
  worker --> archive & review
  worker -- "PDF / image / text" --> claude
  worker --> files & db
  worker --> Domain
  web --> db & Domain
  mcp --> db & Domain
  worker & web -- "ems_v1_ service token" --> api
  api --> emsdb
  api --> bell
  worker -- "notify by role & preference" --> smtp
  users -- "browser" --> edge --> web
  agent -- "Bearer token" --> mcp
  web -. "in-app centre / mail / EMS bell" .-> users
```

## Ingest pipeline

```mermaid
sequenceDiagram
  autonumber
  participant NC as Nextcloud Inbox
  participant W as contracts-worker
  participant C as Claude
  participant DB as contracts-db
  participant EMS as EMS bridge
  participant U as Users

  W->>NC: PROPFIND every 2 min
  NC-->>W: new file
  W->>W: sha256 → duplicate? (skip)
  W->>C: document/image block + one JSON schema<br/>(type, industry, all type-specific fields)
  C-->>W: DocumentExtraction (validated with zod)
  W->>DB: Document + typed record (Contract/Offer, Invoice, Advance, Asset, Receipt, BankTx)
  alt contract / offer
    W->>W: risk score, obligations (notice deadline, renewal window, offer expiry)
  else invoice
    W->>EMS: period energy + market indices
    W->>W: verify lines (volume, unit price vs formula, arithmetic, VAT, overlaps, advances)
  end
  W->>U: notify roles (procurement/commercial/finance/technical) per preference
  W->>NC: MOVE to Archive/<type>/<yyyy> (or Review if confidence < 0.6 / failed)
```

## Decisions

| Decision | Why |
|---|---|
| Separate repo + compose project (`ems-contracts`), attached to `ems_default` as an **external** network | EMS's `qnap-deploy.sh` runs `up --remove-orphans`; any container in project `ems` it doesn't declare would be deleted. Own release cadence, own DB, can't break EMS boot. |
| Own MariaDB, not a schema in the EMS DB | No coupling to EMS `sync()` / tenancy / retention registries; this service's tables are about documents and suppliers, not sites. |
| A narrow **bridge** on the EMS api (`/api/contracts-bridge/v1`) instead of calling dashboard routes | Dashboard routes are web-service, session-auth, licence-gated and page-shaped. The bridge is token-scoped (`site:read`, `energy:read`, `analysis:read`, `notification:write`), tenant-filtered and versioned. |
| Polling WebDAV, not Nextcloud webhooks | `webhook_listeners` is optional and the QNAP runs Nextcloud as a Container Station app; a PROPFIND on a few Inbox folders every 2 min costs nothing. |
| One Claude call per document: classify + extract with a single JSON schema | Half the latency and cost of classify-then-extract; type-specific blocks are nullable. PDFs and photos go in natively, so no OCR stage. |
| Price stored as **components** (fixed / indexed × coefficient + adder / fees / %) | Offers with different structures are only comparable after pricing each on the same volume and market view; collapsing at extraction would hide that. |
| Separate MCP server, not tools inside EMS's MCP | EMS's MCP cannot proxy another server; an MCP client connects to both. |
| One image, three roles (`web`, `worker`, `mcp`); only `web` owns schema sync | Three containers syncing at once race on CREATE INDEX (observed in the first local run). |
