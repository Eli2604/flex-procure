// Advice per screen: what to do next on THIS page, with the intelligence it rests on.
// Each item: { priority: high|medium|low, title, why, intel: [...], href? }.
// intel says what the advice is based on, so a reader can judge it:
//   market   — day-ahead prices and forwards (from the EMS)
//   site     — the site's own measured consumption and assets (EMS)
//   supplier — the supplier's record here: invoice accuracy, over-billing, disputes, response time
//   contract — the contract's terms and dates
//   offers   — the offers or quotes on the table
//   budget   — the budget, advances and actuals
//   invoices — invoice checks against contract and meter
// Pure functions: the service (services/advice.js) gathers the data.

const ORDER = { high: 0, medium: 1, low: 2 };
const eur = (n) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const pct = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;
const sorted = (items) => items.filter(Boolean).sort((a, b) => ORDER[a.priority] - ORDER[b.priority]);
// about: the supplier the item concerns; the page highlights it when the item is hovered.
const item = (priority, title, why, intel, href, about) => ({ priority, title, why, intel, ...(href ? { href } : {}), ...(about ? { about } : {}) });
const sentence = (s) => String(s || '').trim().replace(/[.\s]+$/, '');
const front = (market) => (market?.forwardCurve || []).find((p) => p.price != null) || null;

/** A supplier's record as one readable line; null when there is nothing to say. */
export function supplierNote(name, card) {
  const m = card?.metrics || {};
  if (!card || (card.score == null && !m.invoicesVerified)) return { level: 'unknown', text: `No track record with ${name} yet: no checked invoices or disputes here.` };
  const bad = [];
  if (m.invoiceAccuracy != null && m.invoiceAccuracy < 90) bad.push(`${100 - m.invoiceAccuracy}% of checked invoices were wrong`);
  if (m.overbilledEur > 0) bad.push(`${eur(m.overbilledEur)} over-billed`);
  if (m.disputes > 0) bad.push(`${m.disputes} dispute${m.disputes > 1 ? 's' : ''}`);
  if (m.avgResponseDays != null && m.avgResponseDays > 10) bad.push(`answers offers in ${Math.round(m.avgResponseDays)} days on average`);
  if (bad.length) return { level: 'poor', text: `${name}: ${bad.join(', ')} (score ${card.score ?? '—'}/100).` };
  return { level: 'good', text: `${name} has a clean record here${m.invoicesVerified ? `: ${m.invoicesVerified} invoices checked, ${m.invoiceAccuracy ?? 100}% correct` : ''} (score ${card.score ?? '—'}/100).` };
}

/** Offers page (one site, one utility). */
export function offersAdvice({ rec, comparison, market, cards = {}, current }) {
  const out = (rec?.recommendations || []).filter((r) => !(r.intel || []).includes('offers')).map((r) => item(r.priority, r.action, r.why, r.intel || []));
  const best = comparison?.best && comparison.rows.find((r) => r.id === comparison.best.id);
  if (best) {
    const note = supplierNote(best.supplier, cards[best.supplier]);
    out.push(item(note.level === 'poor' ? 'high' : 'medium', `Best offer on the table: ${best.supplier}`,
      `${comparison.best.why}. ${note.text}${note.level === 'poor' ? ' Weigh that before you sign, or ask for a service credit.' : ''}`, ['offers', 'supplier'], null, best.supplier));
    const cheapest = [...comparison.rows].filter((r) => r.annualCost > 0 && !r.expired).sort((a, b) => a.annualCost - b.annualCost)[0];
    if (cheapest && cheapest.id !== best.id) {
      const worst = cheapest.risk?.factors?.[0]?.reason;
      out.push(item('low', `${cheapest.supplier} is cheapest, by ${eur(best.annualCost - cheapest.annualCost)} a year`,
        `It ranks lower on terms or service${worst ? `: ${sentence(worst)}` : ''}. Ask them to fix that clause and it may become the best offer.`, ['offers', 'contract'], null, cheapest.supplier));
    }
    const f = front(market);
    if (f && best.perMWh) {
      const gap = (best.perMWh - f.price) / f.price;
      out.push(item(gap > 0.35 ? 'medium' : 'low', `Market check: ${eur(best.perMWh)}/MWh all-in vs ${f.product} at ${eur(f.price)}/MWh`,
        gap > 0.35 ? 'The best offer sits well above the forward even allowing for fees and network costs: ask suppliers to re-quote on today\'s forward.'
          : 'The best offer is in line with the forward once fees and network costs are added.', ['market', 'offers']));
    }
  } else if (comparison) out.push(item('medium', 'No offers for this site yet', 'Request at least three; the comparison uses this site\'s measured volume.', ['offers']));
  if (current && comparison?.rows?.length && !comparison.rows.some((r) => r.supplier === current.supplier)) {
    out.push(item('low', `No renewal offer from ${current.supplier} (current supplier)`, 'Ask for one: the incumbent often matches the best offer to keep the customer.', ['contract', 'offers'], null, current.supplier));
  }
  return sorted(out);
}

/** One offer or contract. */
export function offerAdvice({ c, row, rows = [], market, card, profile, dates }) {
  const out = [];
  if (row && rows.length > 1) {
    const priced = rows.filter((r) => r.annualCost > 0);
    const min = Math.min(...priced.map((r) => r.annualCost));
    const rank = rows.findIndex((r) => r.id === row.id) + 1;
    out.push(item(rank === 1 ? 'medium' : 'low', rank === 1 ? 'Ranks first of the offers for this site' : `Ranks ${rank} of ${rows.length} offers for this site`,
      row.annualCost > min ? `${eur(row.annualCost - min)} a year above the cheapest at this site's volume.` : `Cheapest at this site's measured volume${rank > 1 ? ', but it ranks lower on contract risk or supplier service' : ''}.`, ['offers', 'site']));
  }
  const f = front(market);
  if (f && row?.perMWh) {
    const gap = (row.perMWh - f.price) / f.price;
    out.push(item(gap > 0.35 ? 'medium' : 'low', `${eur(row.perMWh)}/MWh all-in; ${f.product} forward ${eur(f.price)}/MWh`,
      gap > 0.35 ? 'Well above the market, even counting fees and network costs: ask for a re-quote.' : 'In line with the market once fees and network costs are added.', ['market']));
  }
  const note = supplierNote(c.supplierName, card);
  out.push(item(note.level === 'poor' ? 'high' : 'low', note.level === 'poor' ? 'Supplier record: check before signing' : 'Supplier record', note.text, ['supplier']));
  const t = c.terms || {};
  if (profile?.annualMWh && t.contractedVolumeMWh) {
    const dev = (profile.annualMWh - t.contractedVolumeMWh) / t.contractedVolumeMWh;
    const band = (t.volumeTolerancePct ?? 10) / 100;
    if (Math.abs(dev) > band) out.push(item('high', `Volume doesn't fit: ${Math.round(t.contractedVolumeMWh)} MWh contracted, ${Math.round(profile.annualMWh)} MWh measured`,
      `${pct(dev)} against a ±${Math.round(band * 100)}% band: the difference is billed at a penalty. Ask for the contracted volume to match what the EMS measures, or a wider band.`, ['site', 'contract']));
  }
  for (const cl of (c.clauseRisks || []).filter((x) => x.severity === 'high').slice(0, 3)) {
    out.push(item('medium', `Negotiate: ${cl.label}${cl.article ? ` (${cl.article})` : ''}`, cl.ask, ['contract']));
  }
  if (c.kind === 'contract' && dates?.noticeDeadline) {
    const days = Math.round((new Date(dates.noticeDeadline) - new Date()) / 864e5);
    if (days >= 0 && days <= 120) out.push(item(days <= 30 ? 'high' : 'medium', `Decide on renewal by ${dates.noticeDeadline}`,
      `${days} days left${c.autoRenewal ? '; after that it renews tacitly' : ''}.`, ['contract'], '#/renewals'));
  }
  return sorted(out);
}

/** Budget page (energy: monthly). */
export function budgetAdvice({ b, market, profile, nextYearVolumeMWh }) {
  const out = []; const T = b.totals || {};
  const f = front(market);
  if (!T.hasBudget) {
    const vol = nextYearVolumeMWh ?? profile?.annualMWh;
    out.push(item('medium', 'No budget set for this year', vol && f
      ? `A starting point: ${Math.round(vol)} MWh (measured) × ${eur(f.price)}/MWh (${f.product} forward) ≈ ${eur(vol * f.price)} for energy, before fees and network costs.`
      : 'Without one, variance can\'t be explained. Base it on the EMS-measured volume and the forward price.', ['site', 'market', 'budget']));
  }
  if (T.budget && T.variance != null) {
    const r = T.variance / T.budget;
    if (Math.abs(r) > 0.05) {
      const e = T.effects || {};
      const top = Object.entries(e).filter(([, v]) => v != null).sort((a, c) => Math.abs(c[1]) - Math.abs(a[1]))[0];
      out.push(item(r > 0.1 ? 'high' : 'medium', `Spending runs ${pct(r)} against budget (${eur(T.variance)} YTD)`,
        top ? `Biggest driver: ${top[0] === 'market' ? 'market prices on the open (unhedged) volume' : top[0] === 'usage' ? 'higher usage' : top[0] === 'weather' ? 'the weather' : 'the hedge price vs budget'} (${eur(top[1])}).${top[0] === 'market' ? ' Fixing more of next year\'s volume limits this.' : top[0] === 'usage' ? ' Check the EMS for a new load or a changed process.' : ''}` : '',
        ['budget', top?.[0] === 'market' ? 'market' : 'site']));
    }
  }
  if (T.advanceGap != null && T.advance && Math.abs(T.advanceGap) > 0.1 * T.advance) {
    out.push(item('medium', T.advanceGap < 0 ? `Advances are too low: expect a top-up of about ${eur(-T.advanceGap)}` : `Advances are too high: about ${eur(T.advanceGap)} should come back`,
      T.advanceGap < 0 ? 'Ask the supplier to raise the monthly advance now, so the settlement invoice isn\'t a surprise.' : 'Ask the supplier to lower the monthly advance; the money is better on your account.', ['budget', 'invoices']));
  }
  if (f && market?.trend30dPct != null && Math.abs(market.trend30dPct) > 5) {
    out.push(item('low', `Forwards ${market.trend30dPct > 0 ? 'rose' : 'fell'} ${Math.abs(market.trend30dPct).toFixed(1)}% in 30 days (${f.product} ${eur(f.price)}/MWh)`,
      market.trend30dPct > 0 ? 'Next year\'s budget needs a higher price, unless the volume is fixed already.' : 'Next year\'s budget can be lower if the volume is still open; consider fixing in tranches.', ['market', 'budget']));
  }
  return sorted(out);
}

/** Investment budget (works / equipment). */
export function capexAdvice({ cap, quotes }) {
  const out = [];
  if (cap.budget == null) out.push(item('medium', 'No investment budget set', cap.quotes.count ? `Quotes range from ${eur(cap.quotes.lowest)} to ${eur(cap.quotes.highest)}; set the budget so each quote shows against it.` : 'Set one to track quotes and invoices against it.', ['budget', 'offers']));
  else if (cap.quotes.count && cap.quotes.lowest > cap.budget) out.push(item('high', `Even the cheapest quote is ${eur(cap.quotes.lowest - cap.budget)} over budget`, 'Negotiate, reduce the scope, or ask for a higher budget before accepting.', ['budget', 'offers']));
  if (quotes) out.push(...quotesAdvice({ cmp: quotes }));
  return sorted(out);
}

/** Works or equipment quotes for one site. */
export function quotesAdvice({ cmp, cards = {} }) {
  const out = [];
  const best = cmp.best && cmp.rows.find((r) => r.id === cmp.best.id);
  if (!best) return [item('medium', 'No quotes yet', 'Ask at least three suppliers; quotes dropped in the customer folder appear here.', ['offers'])];
  const asks = best.risk.clauseRisks.filter((c) => c.score >= 6).slice(0, 2).map((c) => c.ask);
  out.push(item('medium', `Go with ${best.supplier}${asks.length ? ', after negotiating' : ''}`, `${cmp.best.why}.${asks.length ? ` Ask: ${asks.join(' ')}` : ''}`, ['offers', 'contract'], null, best.supplier));
  const cheap = cmp.cheapest && cmp.rows.find((r) => r.id === cmp.cheapest.id);
  if (cheap) out.push(item('low', `${cheap.supplier} is ${eur(best.total - cheap.total)} cheaper, but riskier`,
    `${cheap.risk.factors.slice(0, 2).map((f) => `${sentence(f.reason)}.`).join(' ')} If they fix that, it becomes the better deal.`, ['offers', 'contract'], null, cheap.supplier));
  if (cmp.budget != null && best.total > cmp.budget) out.push(item('high', `${best.supplier} is ${eur(best.total - cmp.budget)} over the budget of ${eur(cmp.budget)}`, 'Negotiate, or raise the budget before accepting.', ['budget'], null, best.supplier));
  const soon = cmp.rows.filter((r) => r.validUntil && !r.expired && (new Date(r.validUntil) - new Date()) / 864e5 <= 30);
  for (const r of soon) out.push(item('medium', `${r.supplier}'s quote expires on ${r.validUntil}`, 'Decide or ask for an extension before then; prices are rarely held after expiry.', ['offers'], null, r.supplier));
  for (const r of cmp.rows) { const n = supplierNote(r.supplier, cards[r.supplier]); if (n.level === 'poor') out.push(item('medium', `Supplier record: ${r.supplier}`, n.text, ['supplier'], null, r.supplier)); }
  return sorted(out);
}

/** Invoices page. */
export function invoicesAdvice({ invoices, cards = {} }) {
  const out = [];
  const differs = invoices.filter((i) => i.verificationStatus === 'differs');
  const claim = differs.reduce((s, i) => s + Math.max(0, Number(i.verification?.impact || 0)), 0);
  if (differs.length) out.push(item('high', `Claim ${eur(claim)} back on ${differs.length} invoice${differs.length > 1 ? 's' : ''}`, 'Each was billed above the contract price or the measured volume; the invoice page lists the lines to dispute.', ['invoices', 'site', 'contract'], '#/invoices?status=differs'));
  const bySupplier = {};
  for (const i of invoices) { const s = (bySupplier[i.supplierName] ??= { n: 0, bad: 0 }); s.n++; if (i.verificationStatus === 'differs') s.bad++; }
  for (const [name, s] of Object.entries(bySupplier)) if (s.bad >= 2) out.push(item('medium', `${name} got ${s.bad} of ${s.n} invoices wrong`, `A pattern, not a one-off: raise it with them, and count it at the next tender. ${supplierNote(name, cards[name]).text}`, ['invoices', 'supplier'], null, name));
  const unverified = invoices.filter((i) => i.verificationStatus === 'unverified').length;
  if (unverified) out.push(item('low', `${unverified} invoice${unverified > 1 ? 's' : ''} can't be checked against the meter`, 'No EMS meter data for that site or period: link the site\'s meter in the EMS to check them.', ['site', 'invoices'], '#/invoices?status=unverified'));
  return sorted(out);
}

/** Renewals page. */
export function renewalsAdvice({ rows, market, offersByContract = {}, cards = {}, now = new Date() }) {
  const out = [];
  for (const r of rows) {
    const offers = offersByContract[r.id] || 0;
    const note = supplierNote(r.supplier, cards[r.supplier]);
    if (r.noticeKnown !== false && r.daysToNotice >= 0 && r.daysToNotice <= 120) {
      out.push(item(r.daysToNotice <= 30 ? 'high' : 'medium', `${r.supplier}: decide by ${r.noticeDeadline} (${r.daysToNotice} days)`,
        `${r.autoRenewal ? 'Renews tacitly otherwise. ' : ''}${offers ? `${offers} offer${offers > 1 ? 's' : ''} on the table for this site.` : 'No offers on the table yet: start the tender now.'}${note.level === 'poor' ? ` ${note.text}` : ''}`,
        ['contract', 'offers', ...(note.level === 'poor' ? ['supplier'] : [])], `#/contract?id=${r.id}`, r.supplier));
    } else if (r.tenderStart && new Date(r.tenderStart) <= now && !offers) {
      out.push(item('medium', `${r.supplier}: the tender should have started on ${r.tenderStart}`, `Ends ${r.endDate}; no offers received yet.`, ['contract', 'offers'], `#/contract?id=${r.id}`, r.supplier));
    }
  }
  if (rows.length && market?.trend30dPct != null && Math.abs(market.trend30dPct) > 5) {
    out.push(item('low', market.trend30dPct > 0 ? 'Rising market: fix renewals early' : 'Falling market: fix renewals in tranches',
      `Forwards ${market.trend30dPct > 0 ? 'rose' : 'fell'} ${Math.abs(market.trend30dPct).toFixed(1)}% in 30 days.`, ['market']));
  }
  return sorted(out);
}

/** Suppliers page. */
export function suppliersAdvice({ cards }) {
  const out = [];
  const scored = cards.filter((c) => c.score != null);
  // The record decides, not the score alone: a high score can hide wrong invoices.
  for (const c of scored) {
    const n = supplierNote(c.supplier, c);
    if (n.level === 'poor') out.push(item(c.score < 60 ? 'high' : 'medium', `${c.supplier}: ${c.metrics?.overbilledEur > 0 ? 'claim back and raise it' : 'weak record'}`,
      `${n.text} Ask for a credit and an explanation; count it in the next tender, or leave them out if it continues.`, ['supplier', 'invoices'], null, c.supplier));
  }
  const top = [...scored].filter((c) => supplierNote(c.supplier, c).level === 'good').sort((a, b) => b.score - a.score)[0];
  if (top && top.score >= 75) out.push(item('low', `Invite ${top.supplier} to the next tender`, `Clean record here (score ${top.score}).`, ['supplier'], null, top.supplier));
  const unknown = cards.filter((c) => !c.metrics?.invoicesVerified);
  if (unknown.length) out.push(item('low', `${unknown.length} supplier${unknown.length > 1 ? 's' : ''} without a checked invoice yet`, `${unknown.map((c) => c.supplier).join(', ')}: their score rests on offers only.`, ['supplier']));
  return sorted(out);
}
