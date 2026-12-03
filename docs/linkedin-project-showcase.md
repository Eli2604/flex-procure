# FleX Procure — LinkedIn project showcase

Copy for the LinkedIn **Projects** section and a launch post. Position FleX Procure as a
working prototype built beside the FleX EMS — the procurement side of the same energy
data — not as a launched commercial product.

## Project title
**FleX Procure — Contract & Procurement Intelligence for the FleX EMS**

## Role
**Product concept, solution architecture & hands-on build**

## Dates
**2026 – present**

## Short description
FleX Procure turns the paperwork around energy — contracts, supplier offers, invoices,
advances, subcontractor quotes — into checked, comparable data, and links it to what the
FleX EMS actually measures. Documents dropped into a customer's Nextcloud folder (or the
web page) are classified and read by AI — a local model through Ollama, or Claude for
contracts and scans — then registered against the right site.

From there it compares offers on the site's own measured volume, scores every contract
clause from the customer's side (take-or-pay, exit fees, tacit renewal…), checks each
invoice line against the contract and the meter data, tracks budget against actual and
contracted volume with the variance explained, and warns the right people before a notice
deadline passes. When procurement accepts an offer, the new contract is written into the
EMS through its own MCP interface, so the EMS optimises and prices the site with it from day
one. Every screen is also available as an MCP tool for an AI assistant.

**Status:** working prototype, self-hosted beside the EMS on a NAS; not commercially
launched. The video uses demo data only.

## Skills
Product Strategy · Solution Architecture · Energy Procurement · Contract Risk Analysis ·
Applied AI (document understanding) · Model Context Protocol (MCP) · Node.js · MariaDB ·
Docker · Self-hosted Systems · Human-in-the-loop Systems

## Links and media
- **Showcase video (≈2½ min, 1280×720 MP4):** [docs/media/flex-procure-linkedin.mp4](media/flex-procure-linkedin.mp4).
  Recorded from the running apps with **dummy data only**. FleX Procure runs on a demo stack
  (fictional customers, suppliers, EANs and figures). The EMS part signs in to the EMS
  itself, running on a throwaway database seeded with the EMS's own fictional fixture
  organisations; Brouwerij De Kade and Logistiek Kade 7 appear in both apps under the same
  site ids. Re-record with [tools/demo](../tools/demo/README.md) after UI changes.
- **Stills:** [EMS map](media/ems-map.jpg) · [EMS schedule](media/ems-schedule.jpg) · [EMS agent](media/ems-agent.jpg) · [offer comparison](media/offer-comparison.jpg) ·
  [clause review](media/clause-review.jpg) · [accept into the EMS](media/accept-into-ems.jpg) ·
  [invoice line by line](media/invoice-line-by-line.jpg) ·
  [budget explained](media/budget-explained.jpg) · [volume vs contracted](media/budget-vs-contracted.jpg)
- **Architecture:** [docs/ARCHITECTURE.md](ARCHITECTURE.md)

## What the video shows (≈2½ min)
1. **Title** — FleX Procure: contracts, offers and invoices, checked against real energy data.
2. **Overview** — every contract, open offers, notice deadlines and invoices that differ, across customers.
3. **Scope on the left** — pick utility and site; every page follows.
4. **Documents** — drop a PDF, Word file or photo (or use the Nextcloud folder); classified and read by AI.
5. **Offers** — compared on the site's EMS-measured volume; price, risk and service; offers through time.
6. **Clause review** — "cheapest isn't safest": each clause scored, with what to ask for.
7. **Accept → EMS** — accepting an offer records the contract in the EMS.
8. **Invoices** — results as chips; one invoice billed 12% more than the meter measured.
9. **Budget** — € variance explained; volume against what is contracted.
10. **Renewals and advice** — notice deadlines; advice from market forwards and the site profile.
11. **The EMS, same customer** — signed in as Brouwerij De Kade: its sites on the map, how a
    site is built (grid, solar, battery, heat pump, chargers), the optimiser's 24-hour
    schedule against day-ahead prices, and a question to the EMS's AI agent.
12. **MCP** — the same answers for an AI assistant.

### Voice-over (English, about 130 words)
"Energy contracts are where a lot of money quietly leaks: an offer that looks cheapest but
locks you in, a renewal nobody cancelled, an invoice built on an estimated reading.
FleX Procure reads every contract, offer and invoice that lands in a customer's folder, and
checks it against what our EMS actually measured. It compares offers on the site's own
volume, scores each clause from the customer's side, and checks invoices line by line
against the meter. When we accept an offer, the EMS gets the new contract straight away.
And the EMS behind it knows every site: how it's built, what it will use tomorrow, and why —
ask its agent. The EMS optimises how a site uses energy; FleX Procure makes sure it is bought
well. Demo data — a working prototype, not a launch."

## Suggested LinkedIn post
An energy management system can optimise every quarter-hour of a site — and still lose money
on the contract behind it.

So I built the other half: **FleX Procure**. It reads the contracts, offers and invoices
that land in a customer's folder, and checks them against what our EMS measured.

· Offers compared on the site's own measured volume — not on the supplier's estimate
· Every clause scored from the customer's side, with what to ask for
· Invoices checked line by line against the contract and the meter
· Budget vs actual and contracted volume, with the difference explained
· Accept an offer, and the EMS gets the new contract immediately — over MCP

Measured data in, better purchasing out. Working prototype, shown with demo data.

#EnergyManagement #Procurement #AI #MCP #EnergyTransition #ProductManagement

## Accuracy guardrails
- Do not claim FleX Procure is launched, sold, or has saved a measured amount for a customer.
- The video and stills are **demo data**; say so wherever they are posted.
- Document reading uses AI (Ollama locally, or Claude); the checks after it — comparison,
  clause scoring, invoice verification, budget variance — are deterministic rules, not an AI decision.
- Clause scoring is a negotiation aid, not legal advice.
- In the EMS part, the agent answers with a small local model (Ollama) and its thinking time
  is cut from the video; the day-ahead prices it plans against are a made-up curve.
- The repository is public: link it as the project URL (https://github.com/Eli2604/flex-procure). It holds no customer data or infrastructure details — keep it that way.
