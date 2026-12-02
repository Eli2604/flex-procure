// Offer comparison. Offers arrive at different dates, for different periods and
// with different price structures, so comparing them means pricing every offer
// against the SAME site volume and the SAME market view, then ranking on a
// weighted blend of price, risk and service.

import { costOf, monthsBetween, round2 } from './pricing.js';
import { scoreContractRisk } from './risk.js';

export const DEFAULT_WEIGHTS = Object.freeze({ price: 0.6, risk: 0.25, service: 0.15 });

/**
 * @param {Array} offers      [{ id, supplier, offeredAt, validUntil, startDate, endDate, priceComponents, ...terms, serviceScore? }]
 * @param {object} ctx        { volumeMWhPerYear, capacityKVA, indices, now, marketVolatility, supplierScores: {name: 0..100} }
 * @param {object} weights    price/risk/service weights (sum normalised)
 */
export function compareOffers(offers, ctx = {}, weights = DEFAULT_WEIGHTS) {
  const w = normalise(weights);
  const rows = offers.map((o) => {
    const months = monthsBetween(o.startDate, o.endDate) || 12;
    const yearlyCtx = {
      volumeMWh: ctx.volumeMWhPerYear ?? 0,
      volumeM3: ctx.volumeM3PerYear ?? 0,
      months: 12,
      capacityKVA: ctx.capacityKVA ?? 0,
      indices: { ...(ctx.indices || {}), ...(o.indexAssumptions || {}) },
    };
    const cost = costOf(o.priceComponents, yearlyCtx);
    const risk = scoreContractRisk(o, ctx);
    const service = o.serviceScore ?? ctx.supplierScores?.[o.supplier] ?? 50;
    const expired = o.validUntil && ctx.now && new Date(o.validUntil) < new Date(ctx.now);
    return {
      id: o.id,
      supplier: o.supplier,
      offeredAt: o.offeredAt,
      validUntil: o.validUntil,
      period: { start: o.startDate, end: o.endDate, months },
      annualCost: cost.total,
      perMWh: cost.perMWh,
      costLines: cost.lines,
      unpriced: cost.unpriced,
      risk,
      service,
      expired: Boolean(expired),
    };
  });

  const priced = rows.filter((r) => !r.unpriced.length && r.annualCost > 0);
  const minCost = Math.min(...priced.map((r) => r.annualCost));
  const maxCost = Math.max(...priced.map((r) => r.annualCost));
  for (const r of rows) {
    // Price score 100 for the cheapest, 0 for the dearest; unpriced offers get no
    // price credit — they cannot win on a number we could not compute.
    const priceScore = r.unpriced.length || !priced.length ? 0
      : maxCost === minCost ? 100 : (100 * (maxCost - r.annualCost)) / (maxCost - minCost);
    r.scores = {
      price: Math.round(priceScore),
      risk: 100 - r.risk.score,
      service: Math.round(r.service),
    };
    r.total = Math.round(w.price * r.scores.price + w.risk * r.scores.risk + w.service * r.scores.service);
  }
  const ranked = [...rows].sort((a, b) => b.total - a.total);
  const eligible = ranked.filter((r) => !r.expired);
  const best = eligible[0] || null;
  const worst = eligible.at(-1) || null;
  return {
    weights: w,
    rows: ranked,
    best: best && { id: best.id, supplier: best.supplier, why: explain(best, ranked) },
    worst: worst && worst !== best ? { id: worst.id, supplier: worst.supplier, why: explain(worst, ranked) } : null,
    spread: priced.length > 1 ? round2(maxCost - minCost) : 0,
  };
}

/** Group offers by offered month for the "through time" view. */
export function offerTimeline(offers, ctx = {}) {
  const { rows } = compareOffers(offers, ctx);
  return rows
    .filter((r) => r.offeredAt)
    .sort((a, b) => new Date(a.offeredAt) - new Date(b.offeredAt))
    .map((r) => ({ offeredAt: r.offeredAt, supplier: r.supplier, perMWh: r.perMWh, total: r.total, id: r.id }));
}

/**
 * A supplier that re-issues its offer for the same delivery period replaces the
 * earlier one. Returns the latest per supplier (by offered date, then id) and the
 * older versions it superseded, each pointing at its replacement.
 */
export function latestPerSupplier(offers) {
  const order = (o) => [String(o.offeredAt || ''), Number(o.id) || 0];
  const sorted = [...offers].sort((a, b) => {
    const [da, ia] = order(a); const [db, ib] = order(b);
    return db.localeCompare(da) || ib - ia; // newest first
  });
  const current = [];
  const superseded = [];
  for (const o of sorted) {
    const newer = current.find((c) => (c.supplier || '').toLowerCase() === (o.supplier || '').toLowerCase()
      && overlap(c, o));
    if (newer) superseded.push({ ...o, supersededBy: newer.id });
    else current.push(o);
  }
  return { current, superseded };
}
const overlap = (a, b) => !a.startDate || !b.startDate || !a.endDate || !b.endDate
  || (new Date(a.startDate) <= new Date(b.endDate) && new Date(b.startDate) <= new Date(a.endDate));

/** Offers overlapping a given delivery period (the "same period" view). */
export function offersForPeriod(offers, start, end) {
  const s = new Date(start);
  const e = new Date(end);
  return offers.filter((o) => new Date(o.startDate) <= e && new Date(o.endDate) >= s);
}

function explain(r, all) {
  const parts = [];
  const cheapest = [...all].filter((x) => x.annualCost > 0 && !x.unpriced.length).sort((a, b) => a.annualCost - b.annualCost)[0];
  if (cheapest && cheapest.id === r.id) parts.push('lowest annual cost');
  else if (cheapest && r.annualCost) parts.push(`€${round2(r.annualCost - cheapest.annualCost)} / year above the cheapest`);
  if (r.unpriced.length) parts.push(`could not price: ${r.unpriced.join(', ')}`);
  parts.push(`risk ${r.risk.level} (${r.risk.score})`);
  if (r.risk.factors[0]) parts.push(r.risk.factors[0].reason.replace(/\.$/, ''));
  parts.push(`service ${r.scores.service}/100`);
  return parts.join('; ');
}

function normalise(w) {
  const s = (w.price || 0) + (w.risk || 0) + (w.service || 0) || 1;
  return { price: (w.price || 0) / s, risk: (w.risk || 0) / s, service: (w.service || 0) / s };
}
