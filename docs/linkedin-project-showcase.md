# FleX Procure — LinkedIn project showcase

Copy for the LinkedIn **Projects** section and a launch post. Position FleX Procure as a
working prototype built beside the FleX EMS — the procurement side of the same energy
data — not as a launched commercial product.

## Project title
**FleX Procure — procurement made easy, on top of the FleX EMS**

## Role
**Product concept, solution architecture & hands-on build**

## Dates
**2026 – present**

## Short description
Procurement made easy: drop a document, and FleX Procure does the rest. It turns the
paperwork around energy and equipment (contracts, supplier offers, invoices, advances,
subcontractor and equipment quotes for solar, CHP/WKK, batteries or heat pumps) into checked,
comparable data, and links it to what the
FleX EMS actually measures. Documents dropped into a customer's Nextcloud folder (or the
web page) are classified and read by AI — a local model through Ollama, or Claude for
contracts and scans — then registered against the right site.

From there it compares offers on the site's own measured volume, scores every contract
clause from the customer's side (take-or-pay, exit fees, tacit renewal…), checks each
invoice line against the contract and the meter data, tracks budget against actual and
contracted volume with the variance explained, and warns the right people before a notice
deadline passes. When procurement accepts an offer, the new contract is written into the
EMS through its own MCP interface, so the EMS optimises and prices the site with it from day
one. Every screen is also available as an MCP tool for an AI assistant and for the EMS's own
agents. An LLM reads, deterministic rules check, MCP connects, agents explain.

**Status:** working prototype, self-hosted beside the EMS on a NAS; not commercially
launched. The video uses demo data only.

## Skills
Product Strategy · Solution Architecture · Energy Procurement · Contract Risk Analysis ·
Applied AI (LLM document understanding) · AI Agents · Model Context Protocol (MCP) · Node.js · MariaDB ·
Docker · Self-hosted Systems · Human-in-the-loop Systems

## Links and media
- **Showcase video (≈1¾ min, 1280×720 MP4):** [docs/media/flex-procure-linkedin.mp4](media/flex-procure-linkedin.mp4).
  Recorded from the running apps with **dummy data only**. FleX Procure runs on a demo stack
  (fictional customers, suppliers, EANs and figures). The EMS part signs in to the EMS
  itself, running on a throwaway database seeded with the EMS's own fictional fixture
  organisations; Brouwerij De Kade and Logistiek Kade 7 appear in both apps under the same
  site ids. The EMS's live readings come from a pretend site hub that pushes dummy values,
  and the folder and architecture scenes are animations. Re-record with [tools/demo](../tools/demo/README.md) after UI changes.
- **Stills:** [customer menu](media/customer-menu.jpg) · [equipment quote](media/equipment-quote.jpg) · [EMS map](media/ems-map.jpg) · [EMS live site](media/ems-live.jpg) · [EMS schedule](media/ems-schedule.jpg) · [EMS agent](media/ems-agent.jpg) · [offer comparison](media/offer-comparison.jpg) ·
  [clause review](media/clause-review.jpg) · [accept into the EMS](media/accept-into-ems.jpg) ·
  [invoice line by line](media/invoice-line-by-line.jpg) ·
  [budget explained](media/budget-explained.jpg) · [volume vs contracted](media/budget-vs-contracted.jpg)
- **Architecture:** [docs/ARCHITECTURE.md](ARCHITECTURE.md)

## What the video shows (≈1¾ min)
1. **Procurement, made easy** — title.
2. **A file drops into the customer's folder** — a CHP (WKK) quote lands in the Nextcloud
   Inbox; it is picked up, read by an LLM, filed to the right site, and the right people are told.
3. **How it works** — animated architecture: folder, web drop and e-mail → LLM reader
   (Ollama or Claude) → FleX Procure's rules ⇄ MCP ⇄ FleX EMS, with an AI assistant and the
   EMS agents on the same MCP tools.
4. **Switch customers like accounts** — the customer menu top right; the header filter shows
   only what the site buys: utilities, works, equipment.
5. **The dropped quote, read line by line** — supplier, items with kW, delivery, warranty; then the
   CHP quotes vendor by vendor (price per kW, budget, risk), with the advice pane beside them.
6. **Offers in three views** — Vendors (latest offer each, with its price history), Price evolution
   (all customers, against the Cal-27 forward) and Price vs risk.
7. **Clause review** — "cheapest isn't safest": each clause scored, with what to ask for.
8. **Accept → EMS** — accepting an offer writes the contract into the EMS over MCP.
9. **Invoices** — one invoice billed 12% more than the meter measured.
10. **Budget and renewals** — variance explained; no silent renewals.
11. **The EMS, same customer** — signed in as Brouwerij De Kade: its sites on the map, live
    readings every ten seconds, how the site is built, the optimiser's 24-hour schedule, and
    a question to the EMS's AI agent.
12. **Ask it, too** — every screen is an MCP tool; closing card.

### Voice-over (English, about 140 words)
"Procurement made easy. Drop a document in the customer's folder — a contract, an invoice, a
quote for a new CHP unit — and that's it. An LLM reads it and files it to the right site.
From there, rules take over: offers compared on what the site really uses, every clause
scored from the customer's side, every invoice line checked against the meter. Accept the
best offer, and the EMS knows the new contract straight away, over MCP. And the EMS behind it
knows every site live: how it's built, what it will do in the next 24 hours, and why — just
ask its agent. An LLM reads, rules check, MCP connects, agents explain. Demo data — a working
prototype, not a launch."

## Suggested LinkedIn post
An energy management system can optimise every quarter-hour of a site — and still lose money
on the contract behind it.

So I built the other half: **FleX Procure — procurement made easy**. Drop a contract, offer,
invoice or equipment quote into the customer's folder, and that's it: an LLM reads it, rules
check it against what our EMS measured, and MCP connects the two systems.

· Offers compared on the site's own measured volume — not on the supplier's estimate
· Every clause scored from the customer's side, with what to ask for
· Invoices checked line by line against the contract and the meter
· Budget vs actual and contracted volume, with the difference explained
· Equipment too: solar, CHP (WKK), batteries, heat pumps
· Accept an offer, and the EMS gets the new contract immediately — over MCP
· Ask either system in plain language: the EMS agents and your assistant use the same MCP tools

Measured data in, better purchasing out. Working prototype, shown with demo data.

#EnergyManagement #Procurement #AI #AIAgents #LLM #MCP #EnergyTransition #ProductManagement

## Accuracy guardrails
- Do not claim FleX Procure is launched, sold, or has saved a measured amount for a customer.
- The video and stills are **demo data**; say so wherever they are posted.
- Document reading uses AI (Ollama locally, or Claude); the checks after it — comparison,
  clause scoring, invoice verification, budget variance — are deterministic rules, not an AI decision.
- Clause scoring is a negotiation aid, not legal advice.
- The folder drop and the architecture are animations of the real flow; the quote shown
  after it went through the real pipeline with a canned extraction (demo stack).
- The EMS's live readings come from a pretend hub pushing dummy values.
- In the EMS part, the agent answers with a small local model (Ollama) and its thinking time
  is cut from the video; the day-ahead prices it plans against are a made-up curve.
- The repository is public: link it as the project URL (https://github.com/Eli2604/flex-procure). It holds no customer data or infrastructure details — keep it that way.
