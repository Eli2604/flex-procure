# Navigation: choosing customer and site

**Decision (3 December 2026): option B, the account menu.** Built the same day.

## Why it changed

The sidebar listed every customer and site and gave utilities a large section of their own.
That list grows with every site, and the utilities took more room than a filter needs.

## Options considered

The three proposals are clickable mockups in
[navigation-proposals.html](navigation-proposals.html) (open the file in a browser). All
three switch customer and site the way you switch accounts in other apps, and all three turn
utilities into a small filter in the page header.

| | Pattern | In short |
|---|---|---|
| A | Workspace switcher, top of the sidebar (Slack, Vercel, Linear) | Customer at the top of the sidebar, site as a second switcher in the header |
| **B** | **Account menu, top right (Google, Microsoft)** | **Customer avatar opens a card: current customer, "Change site", recent customers, "All customers…"** |
| C | Customer rail with a site panel (Slack workspaces, Teams, Discord) | Avatars of pinned customers with attention badges; that customer's sites next to them |

## What B means for the app

- **Sidebar:** only the pages (Overview, Documents, Offers, Budget, Invoices, Renewals,
  Suppliers), plus Notifications and Settings. No site list, no utility section.
- **Top right:** the avatar of the current customer. "All customers" shows a combined avatar.
- **Account card:**
  - the current customer and site;
  - "Change site" opens a site search grouped by region;
  - recently used customers;
  - "All customers…" opens a full search across customers, sites, cities and EANs.
- **Page header:** always names the current customer and site in text next to the avatar,
  so it's clear who you are acting for.
- **Filter:** a small segmented filter in the header, grouped as Utilities · Services ·
  Works · Equipment (solar, CHP/WKK, batteries, heat pumps, EV charging), listing only what
  the current customer or site has documents for, with counts.
- **Unchanged:** the scope stays in the link (`?customer=`, `?site=`, `&utility=`) and is
  remembered per browser.

## Later changes (3 December 2026)

- **Advice moved onto each page.** There is no separate Advice page any more. Offers, a
  single offer or contract, Budget, Invoices, Renewals and Suppliers each open with an
  "Advice" panel about that page. Each item names what it is based on: market prices, EMS
  site data, the supplier's record, contract terms, offers and quotes, budget or invoice
  checks. Old links to the Advice page open Offers.
- **Works and equipment.** With Works or an equipment kind (solar, CHP, batteries, heat
  pumps, EV charging) in the header filter:
  - Offers becomes a **quote comparison**: price per kW or kWh, against the budget, and the
    risk in the terms (advance payment, warranty, delivery, price revision, every clause).
  - Budget becomes an **investment budget**: one amount per year, against the quotes, the
    accepted quote and what is invoiced.

## Trade-off accepted

The proposal recommended A because a sidebar switcher keeps the current customer more visible.
B was chosen for its familiarity and a sidebar that holds only pages. The header text naming
the customer and site covers the visibility concern.
