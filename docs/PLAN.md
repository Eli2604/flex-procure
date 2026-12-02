# Plan

## Go-live runbook — from "built and tested locally" to "running on the QNAP with real documents"

Each block ends with something checkable. Order matters: later blocks need the earlier ones.
**You** = Eli (needs your accounts, network or judgement), **Claude** = can be done in a session.

| Step (~time) | Block | Who | Done when |
|---|---|---|---|
| 0:00–0:20 | **GitHub.** Create empty private repo `Eli2604/flex-procure` (no README/licence). Claude adds the remote and pushes `main`. | You → Claude | Repo shows README with the rendered Mermaid diagram; CI run green; `ghcr.io/eli2604/flex-procure:latest` published |
| 0:20–1:20 | **QNAP install.** From a machine on the NAS LAN/VPN: `bash scripts/qnap-deploy.sh` (host in a gitignored `.deploy.env`). Fix first-run issues (Nextcloud app-password command, EMS root password, edge reload). | You + Claude | `/health` shows `db: ok`, `ems.ok: true`, `llm: auto`; UI opens on `:3150`; `procure_ro` exists on the EMS DB |
| 1:20–2:00 | **Link check.** Run site sync; confirm customers/sites and EANs match EMS; folders `/Customers/<Customer>/Inbox` appear in Nextcloud; add staff to group `procure`. | You + Claude | Every EMS site has a folder; a test notification reaches the EMS bell |
| 2:00–3:30 | **Extraction eval.** 3–5 real (anonymised if needed) documents per type: contract, offer, invoice, advance, receipt, nameplate photo, bank statement. Drop them; record type accuracy, key-field accuracy, which provider answered, escalation reasons, time per document. Tune `PROCURE_ESCALATE_CONFIDENCE` / `PROCURE_ESCALATE_TYPES`; decide whether to pull a vision model (`PROCURE_OLLAMA_VISION_MODEL=qwen2.5vl:3b`, needs the Ollama memory cap raised from 3 GB). | You (documents) + Claude (scoring) | Eval table in `docs/EVAL.md`; thresholds committed |
| 3:30–4:30 | **Invoice verification on real data.** 2 real electricity invoices for an EMS-measured site: compare line by line, tune tolerances (volume 2 %, price 1 %), check pro-rating against `site_period_costs` coverage. | You + Claude | Both invoices verified with explainable differences or `ok` |
| 4:30–5:20 | **Degree days for the budget** (open item 7.3): Open-Meteo archive from site lat/lng, Belgian 16.5 °C base, normals; wire into `ems.degreeDays`. Seed one site's 2026 budget. | Claude | Budget screen shows a non-zero weather effect for gas/heat months |
| 5:20–5:45 | **Backups.** Nightly `mariadb-dump` of `procure-db` + rsync of `/data/docs` into the NAS backup share. | Claude, you approve target | One restore tested |
| 5:45–6:00 | **Handover.** Update README/ARCHITECTURE with what changed; create the Shortcut epic/stories from the backlog below (on your confirmation). | Claude | Stories created; open issues listed |

Risks that can eat the buffer: QNAP Ollama is CPU-only with a 3 GB cap (a long contract on `llama3.2` can take minutes — that's why contracts/offers/invoices escalate by default); the EMS DB root password may not be in the container env if the EMS uses an external database (then create `procure_ro` by hand — [DEPLOY.md](DEPLOY.md)).

## Backlog — features and stories

✅ implemented · 🟡 partial · ⬜ next. Estimates: 1 trivial · 3 day · 5 half-week · 8 week.
Proposed Shortcut epic: **EMS-PROCURE**.

### F1 Document intake (folder drop)

| # | Story | Est | Status |
|---|---|---|---|
| 1.1 | Poll `/Customers/<Customer>/[<Site>/]Inbox` over WebDAV; move to `Archive/<type>/<yyyy>` or `Review` | 3 | ✅ |
| 1.2 | Classify type and industry | 3 | ✅ |
| 1.3 | Extract contract/offer: period, T&Cs, price formula components, volumes, hedges, parties, offered date, notice, renewal | 5 | ✅ |
| 1.4 | Extract invoice, advance, receipt, nameplate, bank statement | 3 | ✅ |
| 1.5 | Site matching by EAN (EMS Grid asset) → site folder → address/name → single site | 2 | ✅ |
| 1.6 | Idempotency on content hash; low confidence → Review + admin notification | 1 | ✅ |
| 1.7 | Manual upload (drag & drop) through the same pipeline | 1 | ✅ |
| 1.8 | **Ollama and/or Claude** router with escalation policy and per-document provider log | 3 | ✅ |
| 1.9 | Reviewer correction screen (re-type, re-assign site) | 3 | 🟡 API only |
| 1.10 | Extraction eval set + scoring script | 3 | ⬜ (6h block 4) |
| 1.11 | Local vision model for photos/scans | 2 | ⬜ (decision in 6h block 4) |
| 1.12 | E-mail intake | 3 | ⬜ |
| 1.13 | Word `.docx` intake (text + tables as rows); `.doc` refused with guidance | 2 | ✅ |
| 1.14 | Same terms in another file = copy, not a second offer; re-issued offer supersedes the earlier one in the ranking | 2 | ✅ |
| 1.15 | Configurable categories (icon, roles, extra fields to extract; custom categories) | 3 | ✅ |
| 1.16 | Configurable Nextcloud source folders, linked per customer/site or "subfolders are customers" | 3 | ✅ |
| 1.17 | Subcontractor quotes (works) as a category, linked to the EMS subcontractor register | 2 | ✅ |

### F2 Automatic contract registration

| # | Story | Est | Status |
|---|---|---|---|
| 2.1 | Contract/offer records with full terms; supplier register | 2 | ✅ |
| 2.2 | One-click "accept offer" → contract | 2 | 🟡 status PATCH only |
| 2.3 | Accept an offer → contract here + site (if new) and energy contract in the EMS via its MCP; renewal ends the previous | 5 | ✅ |

### F3 Supplier & tariff comparison

| # | Story | Est | Status |
|---|---|---|---|
| 3.1 | Price every offer on the site's EMS volume and current indices | 3 | ✅ |
| 3.2 | Weighted price / risk / service ranking; best & worst with reasons; spread | 2 | ✅ |
| 3.3 | Through-time and same-period views | 2 | ✅ |
| 3.4 | Request-for-offer pack to suppliers | 5 | ⬜ |

### F4 Contract risk scoring

| # | Story | Est | Status |
|---|---|---|---|
| 4.1 | Factor-based score with reasons | 3 | ✅ |
| 4.4 | Clause-by-clause review (CUAD-based taxonomy), scored with why + ask | 3 | ✅ |
| 4.2 | Volume mismatch vs measured usage | 1 | ✅ |
| 4.3 | Counterparty risk | 5 | ⬜ |

### F5 Obligations & deadlines

| # | Story | Est | Status |
|---|---|---|---|
| 5.1 | Derive notice, end, tender window, price-fix windows, offer expiry, warranty | 2 | ✅ |
| 5.2 | Reminders 120/90/60/30/14/7/1 days + overdue, de-duplicated | 2 | ✅ |
| 5.3 | Renewal timeframe screen | 1 | ✅ |
| 5.4 | ICS calendar feed | 2 | ⬜ |

### F6 Invoice verification

| # | Story | Est | Status |
|---|---|---|---|
| 6.1 | Line by line: billed vs expected qty, price and amount per line; fees per calendar month; regulated lines marked; unbilled contract items listed | 3 | ✅ |
| 6.2 | Overlapping periods, advances deducted vs paid | 2 | ✅ |
| 6.3 | Dispute register → supplier scorecards | 1 | ✅ |
| 6.4 | Network & tax lines vs regulated tariffs | 5 | ⬜ |
| 6.5 | Gas volume from EMS | 3 | ⬜ |

### F7 Budget

| # | Story | Est | Status |
|---|---|---|---|
| 7.1 | Monthly budget vs advance vs actual (EMS → invoice fallback) vs hedged, switchable € / volume | 3 | ✅ |
| 7.2 | Variance split weather / usage / market / hedge | 3 | 🟡 maths ✅, degree days not fed |
| 7.3 | Degree days from site lat/lng | 3 | ⬜ (6h block 6) |
| 7.4 | Budget from an EMS simulation | 3 | ⬜ |
| 7.5 | PSD2 bank feed | 8 | ⬜ bank statements as documents work today |
| 7.6 | Advance revision suggestion on screen | 1 | 🟡 function only |
| 7.7 | Optional export of actuals/advances to Actual Budget (`@actual-app/api`) | 2 | ⬜ only if a customer asks — see ARCHITECTURE §3 |

### F8–F11 Suppliers, advice, notifications, MCP

| # | Story | Est | Status |
|---|---|---|---|
| 8.1 | Supplier scorecard | 2 | ✅ |
| 9.1 | Procurement advice: volume after investments, structure, timing, renewal urgency, best offer | 3 | ✅ |
| 9.2 | Planned investments from EMS simulation scenarios | 3 | ⬜ |
| 9.3 | Weekly digest | 1 | ✅ |
| 10.1 | Role routing + per-user channels (mail, in-app, EMS bell) | 2 | ✅ |
| 11.1 | 15 tools over MCP and as an OpenAPI tool server (Open WebUI) | 3 | ✅ |
| 11.3 | Verify registration in the EMS Open WebUI (v0.11.4) | 1 | ⬜ |
| 11.2 | Per-user MCP tokens | 2 | ⬜ |

### F12 Platform & deployment

| # | Story | Est | Status |
|---|---|---|---|
| 12.1 | Image (web/worker/mcp), own compose project on `ems_default`, own MariaDB | 2 | ✅ |
| 12.2 | EMS link via the EMS MCP (6 new EMS tools, org token); DB link as fallback | 3 | ✅ hotfixed on the QNAP |
| 12.8 | One EMS token per customer organisation (today: one) | 2 | ⬜ |
| 12.3 | `qnap-deploy.sh` / `qnap-install.sh` | 3 | ✅ not yet run on the NAS |
| 12.4 | CI: tests + ghcr image | 1 | ✅ activates on push |
| 12.5 | CI job: verify `src/ems/schema.js` against the latest EMS `main` models | 2 | ⬜ |
| 12.6 | Backups | 2 | ⬜ (6h block 7) |
| 12.7 | SSO with EMS accounts | 5 | ⬜ |
