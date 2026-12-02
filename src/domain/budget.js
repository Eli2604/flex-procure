// Monthly budget tracking per utility: Budget (manual or simulated) vs Advance vs
// Actual (EMS / PSD2 / document) vs Hedged, with the difference explained.
//
// The variance is decomposed the standard way so the parts add up exactly:
//   ΔCost = (Va − Vb)·Pb            volume effect
//         + (Pa − Pb)·Va            price effect
// and the volume effect is further split into a weather part (degree-day
// normalisation, heating/cooling utilities only) and a residual "usage" part.
// The price effect is split into the hedged share (locked, so zero market
// effect) and the open share, which is the market effect.

import { round2 } from './pricing.js';

/**
 * @param {object} m  one month for one utility:
 *   { month:'2026-01', utility, budget:{volume, price}, advance:{amount},
 *     actual:{volume, price, source}, hedge:{volume, price},
 *     contracted:{volume, tolerancePct} (from the contract(s) covering the month),
 *     degreeDays:{actual, normal}, weatherSensitivity (0..1 share of volume driven by degree days) }
 *
 * No budget for a month means no budget variance — not "everything is variance". The
 * volume view compares against what is CONTRACTED (the contract's volume for the month),
 * falling back to the budgeted volume only when no contract states one.
 */
export function monthVariance(m) {
  const hasBudget = m.budget != null && (num(m.budget.volume) > 0 || num(m.budget.price) > 0);
  const Vb = num(m.budget?.volume), Pb = num(m.budget?.price);
  const Va = num(m.actual?.volume), Pa = num(m.actual?.price);
  const budgetCost = Vb * Pb;
  const actualCost = Va * Pa;
  const advance = num(m.advance?.amount);
  const hedgedVol = Math.min(num(m.hedge?.volume), Va || Infinity);
  const hedgedPrice = m.hedge?.price != null ? num(m.hedge.price) : null;
  const unit = m.unit || 'MWh';

  // Weather, in volume first: what would the month have needed at normal degree days?
  let weatherVol = 0;
  const dd = m.degreeDays;
  const sens = m.weatherSensitivity ?? 0;
  if (dd?.actual != null && dd?.normal > 0 && sens > 0 && Va > 0) {
    const sensitiveVol = Va * sens;
    weatherVol = sensitiveVol - sensitiveVol * (dd.normal / dd.actual);
  }

  // A month without an actual yet (the rest of the year) is planned, not under-spent.
  const hasActual = m.actual != null && m.actual.volume != null;
  // € view: only meaningful against a budget, and only once the month has an actual.
  let money = { budget: hasBudget ? round2(budgetCost) : null, variance: null, effects: null,
    explanation: [hasBudget ? 'No actual for this month yet' : 'No budget set for this month'] };
  if (hasBudget && hasActual) {
    const volumeEffect = (Va - Vb) * Pb;
    const priceEffect = (Pa - Pb) * Va;
    const weather = weatherVol * Pb;
    const usage = volumeEffect - weather;
    // Market: only the open (unhedged) volume feels the market.
    const openShare = Va > 0 ? Math.max(0, (Va - hedgedVol) / Va) : 1;
    const market = priceEffect * openShare;
    const hedgeEffect = priceEffect - market; // price difference on locked volume
    const explanation = [];
    const say = (v, pos, neg) => Math.abs(v) >= 1 && explanation.push(`${v > 0 ? pos : neg} (${v > 0 ? '+' : ''}€${round2(v)})`);
    say(weather, 'Colder/warmer than normal raised consumption', 'Milder weather than normal lowered consumption');
    say(usage, 'Higher usage than budgeted', 'Lower usage than budgeted');
    say(market, 'Market prices above budget on the open position', 'Market prices below budget on the open position');
    say(hedgeEffect, 'Hedged price above budget price', 'Hedged price below budget price');
    money = { budget: round2(budgetCost), variance: round2(actualCost - budgetCost),
      effects: { weather: round2(weather), usage: round2(usage), market: round2(market), hedge: round2(hedgeEffect) }, explanation };
  }

  // Volume view: actual against what is contracted (else the budgeted volume).
  const hasContracted = m.contracted?.volume != null && num(m.contracted.volume) > 0;
  const ref = hasContracted ? 'contracted' : Vb > 0 ? 'budget' : null;
  const Vr = hasContracted ? num(m.contracted.volume) : Vb;
  const volumeExplanation = [];
  if (!ref) volumeExplanation.push('No contracted or budgeted volume for this month');
  const sayV = (v, pos, neg) => Math.abs(v) >= 0.0005 && volumeExplanation.push(`${v > 0 ? pos : neg} (${v > 0 ? '+' : ''}${round3(v)} ${unit})`);
  sayV(weatherVol, 'Colder/warmer than normal', 'Milder weather than normal');
  if (ref && hasActual) sayV((Va - Vr) - weatherVol, `Higher usage than ${ref}`, `Lower usage than ${ref}`);
  if (ref && !hasActual) volumeExplanation.push('No actual for this month yet');
  const tol = hasContracted ? m.contracted.tolerancePct : null;
  if (tol != null && Vr > 0 && Va > 0 && Math.abs(Va - Vr) / Vr * 100 > tol) {
    volumeExplanation.push(`Outside the contract's ±${tol}% volume tolerance — check for penalties`);
  }

  return {
    month: m.month, utility: m.utility,
    volume: {
      unit, reference: ref, contracted: hasContracted ? round3(Vr) : null, budget: round3(Vb), actual: round3(Va),
      hedged: round3(hedgedVol === Infinity ? 0 : hedgedVol),
      variance: ref && hasActual ? round3(Va - Vr) : null,
      effects: { weather: round3(weatherVol), usage: ref && hasActual ? round3((Va - Vr) - weatherVol) : null }, explanation: volumeExplanation,
    },
    hasBudget, hasActual,
    budget: money.budget, advance: round2(advance), actual: round2(actualCost),
    hedged: { volume: hedgedVol, price: hedgedPrice, share: Va > 0 ? round2(hedgedVol / Va) : 0 },
    variance: money.variance,
    // + = over-advanced (refund expected). Only where advances are actually paid.
    advanceGap: advance > 0 && hasActual ? round2(advance - actualCost) : null,
    effects: money.effects || { weather: null, usage: null, market: null, hedge: null },
    explanation: money.explanation,
    actualSource: m.actual?.source || null,
  };
}

/**
 * Year-to-date roll-up for one utility. The comparison figures (budget, contracted) count
 * only the months that have an actual, so a full-year budget is never set against ten months
 * of usage. `plannedYear` keeps the whole-year budget for reference.
 */
export function budgetSummary(months) {
  const all = months.map(monthVariance);
  const rows = all.filter((r) => r.hasActual);
  const total = (vals) => { const v = vals.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
  const r2 = (x) => (x == null ? null : round2(x)); const r3 = (x) => (x == null ? null : round3(x));
  const sum = (k) => r2(total(rows.map((r) => r[k])));
  const eff = (k) => r2(total(rows.map((r) => r.effects[k])));
  const vsum = (k) => r3(total(rows.map((r) => r.volume[k])));
  const refs = [...new Set(rows.map((r) => r.volume.reference).filter(Boolean))];
  return {
    rows: all,
    volumeTotals: {
      unit: rows[0]?.volume.unit || 'MWh', reference: refs.length === 1 ? refs[0] : refs.length ? 'mixed' : null,
      contracted: vsum('contracted'), budget: vsum('budget'), actual: vsum('actual'), hedged: vsum('hedged'), variance: vsum('variance'),
      effects: { weather: r3(total(rows.map((r) => r.volume.effects.weather))), usage: r3(total(rows.map((r) => r.volume.effects.usage))) },
    },
    totals: {
      hasBudget: all.some((r) => r.hasBudget), plannedYear: r2(total(all.map((r) => r.budget))),
      budget: sum('budget'), advance: sum('advance'), actual: sum('actual'), variance: sum('variance'), advanceGap: sum('advanceGap'),
      effects: { weather: eff('weather'), usage: eff('usage'), market: eff('market'), hedge: eff('hedge') },
    },
  };
}

/** Suggest a revised monthly advance from the YTD run-rate and remaining months. */
export function suggestAdvance(summary, remainingForecastCost, remainingMonths) {
  if (!remainingMonths) return null;
  const gap = summary.totals.actual - summary.totals.advance; // + = under-advanced
  return round2((remainingForecastCost + gap) / remainingMonths);
}

const round3 = (x) => Math.round(x * 1000) / 1000;
const num = (x) => (x == null || Number.isNaN(Number(x)) ? 0 : Number(x));
