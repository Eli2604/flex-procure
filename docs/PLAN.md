# Plan — features and stories

Status: ✅ implemented in this repo (v0.1) · 🟡 partial · ⬜ next

Estimates follow the EMS convention (1 trivial · 3 day · 5 half-week · 8 week).
Proposed Shortcut epic: **EMS-PROCURE** (or `EMS-FEEDS` + `EMS-UX` if no new epic).

## F1 Document intake (folder drop)
| # | Story | Est | Status |
|---|---|---|---|
| 1.1 | Poll `/Customers/<Customer>/[<Site>/]Inbox` over WebDAV; move to `Archive/<type>/<yyyy>` or `Review` | 3 | ✅ |
| 1.2 | Classify type (bank statement, offer, contract, invoice, advance, receipt, nameplate, installation picture, guarantee, …) and industry (electricity, gas, water, telecom, insurance, maintenance, …) | 3 | ✅ |
| 1.3 | Extract contract/offer: period, T&Cs, price formula components, volumes, hedges, parties, offered date, notice, renewal | 5 | ✅ |
| 1.4 | Extract invoice (period, lines, VAT, totals, advances), advance (period, amount), receipt (items, prices), nameplate (brand, serial, ratings), bank statement (transactions) | 3 | ✅ |
| 1.5 | Site matching by EAN → site folder → address/name hint → single site | 2 | ✅ |
| 1.6 | Idempotency on content hash; low-confidence → Review + admin notification | 1 | ✅ |
| 1.7 | Manual upload (drag & drop) through the same pipeline | 1 | ✅ |
| 1.8 | Reviewer correction screen (re-type, re-assign site) | 3 | 🟡 API only (`PATCH /api/documents/:id`) |
| 1.9 | E-mail intake (forward to an inbox) | 3 | ⬜ |
| 1.10 | Eval set of real (anonymised) documents to measure extraction accuracy per type | 5 | ⬜ |

## F2 Automatic contract registration
| 2.1 | Contract/offer records with full terms; supplier register auto-filled | 2 | ✅ |
| 2.2 | Accept offer → becomes contract (status flow offered → accepted → active → ended) | 2 | 🟡 status PATCH; no one-click "accept" yet |
| 2.3 | Push accepted electricity/gas contracts into EMS `SiteEnergyContracts` so the optimiser prices with them | 5 | ⬜ (needs a write path on the bridge) |

## F3 Supplier & tariff comparison
| 3.1 | Price every offer on the site's measured volume and current indices from EMS | 3 | ✅ |
| 3.2 | Ranking on weighted price / risk / service; best & worst with reasons; spread | 2 | ✅ |
| 3.3 | "Through time" (by offered date) and "same period" views | 2 | ✅ |
| 3.4 | Tender pack: request offers from suppliers for a site (reuse EMS works-tender flow) | 5 | ⬜ |

## F4 Contract risk scoring
| 4.1 | Factor-based score (indexed exposure × volatility, take-or-pay, tolerance, renewal trap, termination fee, unilateral change, lock-in, missing terms) with reasons | 3 | ✅ |
| 4.2 | Volume mismatch vs measured usage (uses EMS profile) | 1 | ✅ |
| 4.3 | Counterparty risk (supplier credit / news via EMS feeds) | 5 | ⬜ |

## F5 Obligations & deadline monitoring
| 5.1 | Derive notice deadline, contract end, tender window, price-fix windows, offer expiry, warranty end | 2 | ✅ |
| 5.2 | Reminders at 120/90/60/30/14/7/1 days and overdue, de-duplicated | 2 | ✅ |
| 5.3 | Renewal timeframe screen | 1 | ✅ |
| 5.4 | Calendar feed (ICS) per user | 2 | ⬜ |

## F6 Invoice verification
| 6.1 | Line-level check: billed volume vs EMS-measured, unit price vs contract formula with period indices, arithmetic, VAT rate, totals | 3 | ✅ |
| 6.2 | Overlapping periods (double billing), advances deducted vs paid | 2 | ✅ |
| 6.3 | Dispute register feeding supplier scorecards | 1 | ✅ |
| 6.4 | Network & tax lines vs regulated tariffs (EMS distribution tariff catalogue) | 5 | ⬜ |
| 6.5 | Gas volume from EMS (bridge returns `gasMWh: null` today) | 3 | ⬜ |

## F7 Budget
| 7.1 | Monthly per utility: budget (manual/simulation) vs advance vs actual (EMS → invoice fallback) vs hedged | 3 | ✅ |
| 7.2 | Variance explained: weather (degree days), usage, market (open position), hedge | 3 | 🟡 maths ✅; degree days not yet fed (bridge returns `[]`) |
| 7.3 | Degree days from site lat/lng (Open-Meteo archive) with Belgian normals | 3 | ⬜ |
| 7.4 | Budget import from an EMS simulation | 3 | ⬜ |
| 7.5 | PSD2 bank feed (actual payments) | 8 | ⬜ (no PSD2 in EMS; bank statements via documents work today) |
| 7.6 | Suggested advance revision | 1 | 🟡 function exists, not on screen |

## F8 Supplier performance
| 8.1 | Scorecard: invoice accuracy, over-billing, timeliness, disputes, competitiveness, response time | 2 | ✅ |

## F9 Procurement recommendations
| 9.1 | Volume after planned investments; structure (dynamic vs fixed vs split) from flexibility & volatility; timing from forward trend & curve shape; renewal urgency; best offer | 3 | ✅ |
| 9.2 | Planned investments from accepted EMS simulation scenarios (bridge returns `[]` today) | 3 | ⬜ |
| 9.3 | Weekly digest to procurement | 1 | ✅ |

## F10 Notifications
| 10.1 | Routing doc type / event → roles; per-user channels (mail, in-app centre, EMS bell), doc-type and customer filters | 2 | ✅ |
| 10.2 | EMS bell via bridge `POST /notifications` | 1 | ✅ |

## F11 MCP
| 11.1 | 13 tools: sites, document search/extraction, contracts, compare offers, budget, verify invoice, discrepancies, deadlines, supplier scorecards, recommendation, assets | 3 | ✅ |
| 11.2 | Per-user MCP tokens (today one service token) | 2 | ⬜ |

## F12 Platform & deployment
| 12.1 | Docker image (web/worker/mcp roles), compose project on `ems_default`, own MariaDB | 2 | ✅ |
| 12.2 | `qnap-deploy.sh` → `qnap-install.sh`: discovers EMS, generates secrets, provisions Nextcloud user/app password/folders/share, mints EMS token, builds, starts, registers edge route, health-checks | 3 | ✅ (not yet run against the NAS) |
| 12.3 | EMS bridge (`feat/contracts-bridge`): router, scopes, tenant filter, webhook catalogue rows, `notification:write`, edge host | 3 | ✅ branch, not merged |
| 12.4 | CI: tests + ghcr image | 1 | ✅ (activates once pushed to GitHub) |
| 12.5 | Backups of contracts-db + /data/docs into the EMS backup job | 2 | ⬜ |
| 12.6 | SSO with EMS accounts (OIDC) instead of local users | 5 | ⬜ |
