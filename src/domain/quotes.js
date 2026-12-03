// Works and equipment quotes: risk and comparison. Unlike a supply contract there is no
// volume to price on: a quote is a one-off amount, compared on price (and price per kW /
// kWh for equipment), against the investment budget, and on what the terms leave at the
// customer's risk (advance payment, warranty, delivery commitment, price revision).

import { scoreClauses } from './clauses.js';

const pct = (s) => { const m = String(s || '').match(/(\d+(?:[.,]\d+)?)\s*%/); return m ? Number(m[1].replace(',', '.')) : null; };

/** The share paid before delivery, from the payment terms ("40% at order, 60% at commissioning"). */
export function advanceShare(paymentTerms) {
  const s = String(paymentTerms || '');
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*%\s*(?:at|bij|à la|a la|on|upon)?\s*(?:order|bestelling|commande|signature|ondertekening|signing|aanvang|start)/i);
  return m ? Number(m[1].replace(',', '.')) : /vooraf|in advance|à la commande|bij bestelling/i.test(s) ? pct(s) : null;
}

/**
 * Risk of one quote, 0..100 with readable factors (same shape as contract risk).
 * @param q    { kind: 'works'|'equipment', total, warrantyMonths, paymentTerms, validUntil,
 *              deliveryDate|startDate, includesInstallation, inEmsRegister, clauses }
 */
export function scoreQuoteRisk(q, { now = new Date() } = {}) {
  const factors = [];
  const add = (key, points, reason) => points > 0 && factors.push({ key, points: Math.round(points), reason });
  const clauseRisks = scoreClauses(q.clauses || []);
  const has = (t) => clauseRisks.some((c) => c.type === t);

  // Each clause above 4/10 counts: 5 → 3 points … 9 → 15.
  for (const c of clauseRisks) if (c.score >= 5) add(`clause_${c.type}`, (c.score - 4) * 3, `${c.label}${c.value ? ` (${c.value})` : ''}: ${c.summary || c.why}`);

  const adv = advanceShare(q.paymentTerms);
  if (!has('advance_payment') && adv != null) {
    if (adv >= 50) add('advance', 16, `${adv}% paid at order, before anything is delivered.`);
    else if (adv >= 30) add('advance', 9, `${adv}% paid at order.`);
  }
  if (!has('warranty')) {
    if (q.warrantyMonths == null) add('warranty', 8, 'No warranty stated.');
    else if (q.warrantyMonths < 12) add('warranty', 14, `Warranty only ${q.warrantyMonths} months.`);
    else if (q.warrantyMonths < 24) add('warranty', 7, `Warranty ${q.warrantyMonths} months; 5 years is common for this kind of investment.`);
  }
  if (!(q.deliveryDate || q.startDate) && !has('delivery_commitment')) add('no_date', 6, q.kind === 'works' ? 'No start date stated.' : 'No delivery date stated.');
  if (q.kind === 'equipment') {
    if (q.includesInstallation === false) add('install', 9, 'Installation and commissioning not included: extra cost outside this price.');
    else if (q.includesInstallation == null) add('install', 4, 'Unclear whether installation is included.');
  }
  if (q.kind === 'works' && q.inEmsRegister === false) add('new_firm', 6, 'Firm not yet in the EMS subcontractor register: no track record.');
  if (q.validUntil && new Date(q.validUntil) < now) add('expired', 8, `Quote expired on ${q.validUntil}: the price must be re-confirmed.`);

  const score = Math.min(100, factors.reduce((s, f) => s + f.points, 0));
  return { score, level: score >= 45 ? 'high' : score >= 20 ? 'medium' : 'low', factors: factors.sort((a, b) => b.points - a.points), clauseRisks };
}

/** Rated power (kW) and storage (kWh) a quote delivers, summed over its items. */
export function capacityOf(items = []) {
  let kw = 0; let kwh = 0;
  for (const i of items) { const n = Number(i.quantity) || 1; kw += (Number(i.ratedKw) || 0) * n; kwh += (Number(i.capacityKwh) || 0) * n; }
  return { kw: kw || null, kwh: kwh || null };
}

/**
 * Rank quotes: score = price (cheapest = 100) × weight + (100 − risk) × weight.
 * When the quotes deliver capacity, price is compared per kW (or per kWh for storage), so a
 * bigger unit at a higher total isn't punished for being bigger.
 */
export function compareQuotes(quotes, { budget = null, weights = { price: 0.6, risk: 0.4 }, now = new Date() } = {}) {
  const rows = quotes.filter((q) => q.total > 0).map((q) => {
    const risk = scoreQuoteRisk(q, { now });
    const cap = capacityOf(q.items);
    return { ...q, risk, capacity: cap, perKw: cap.kw ? q.total / cap.kw : null, perKwh: cap.kwh ? q.total / cap.kwh : null,
      vsBudget: budget != null ? q.total - budget : null, advancePct: advanceShare(q.paymentTerms), expired: Boolean(q.validUntil && new Date(q.validUntil) < now) };
  });
  if (!rows.length) return { rows, best: null, cheapest: null, spread: 0, basis: 'total', weights };
  const basis = rows.every((r) => r.perKwh) ? 'perKwh' : rows.every((r) => r.perKw) ? 'perKw' : 'total';
  const unit = (r) => (basis === 'total' ? r.total : r[basis]);
  const min = Math.min(...rows.map(unit));
  for (const r of rows) {
    r.scores = { price: Math.round((100 * min) / unit(r)), risk: 100 - r.risk.score };
    r.total_score = Math.round(r.scores.price * weights.price + r.scores.risk * weights.risk);
  }
  rows.sort((a, b) => b.total_score - a.total_score);
  const cheapest = [...rows].sort((a, b) => a.total - b.total)[0];
  const best = rows[0];
  const eur = (n) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
  const why = (r) => [`${eur(r.total)}${basis === 'perKw' ? ` (${eur(r.perKw)}/kW)` : basis === 'perKwh' ? ` (${eur(r.perKwh)}/kWh)` : ''}`,
    `risk ${r.risk.level}`, r.warrantyMonths ? `${r.warrantyMonths} months warranty` : null, r.advancePct != null ? `${r.advancePct}% at order` : null].filter(Boolean).join(' · ');
  const totals = rows.map((r) => r.total);
  return {
    rows, basis, weights, spread: Math.max(...totals) - Math.min(...totals),
    best: { id: best.id, supplier: best.supplier, why: why(best) },
    cheapest: cheapest.id !== best.id ? { id: cheapest.id, supplier: cheapest.supplier, why: `${why(cheapest)}; ${cheapest.risk.factors[0]?.reason || ''}`.trim() } : null,
  };
}
