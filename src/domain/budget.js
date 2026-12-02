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
 *     degreeDays:{actual, normal}, weatherSensitivity (0..1 share of volume driven by degree days) }
 */
export function monthVariance(m) {
  const Vb = num(m.budget?.volume), Pb = num(m.budget?.price);
  const Va = num(m.actual?.volume), Pa = num(m.actual?.price);
  const budgetCost = Vb * Pb;
  const actualCost = Va * Pa;
  const advance = num(m.advance?.amount);
  const hedgedVol = Math.min(num(m.hedge?.volume), Va || Infinity);
  const hedgedPrice = m.hedge?.price != null ? num(m.hedge.price) : null;

  const volumeEffect = (Va - Vb) * Pb;
  const priceEffect = (Pa - Pb) * Va;

  // Weather: what volume would the month have needed at normal degree days?
  let weather = 0;
  const dd = m.degreeDays;
  const sens = m.weatherSensitivity ?? 0;
  if (dd?.actual != null && dd?.normal > 0 && sens > 0 && Va > 0) {
    const sensitiveVol = Va * sens;
    const normalisedVol = sensitiveVol * (dd.normal / dd.actual);
    weather = (sensitiveVol - normalisedVol) * Pb;
  }
  const usage = volumeEffect - weather;

  // Market: only the open (unhedged) volume feels the market.
  const openShare = Va > 0 ? Math.max(0, (Va - hedgedVol) / Va) : 1;
  const market = priceEffect * openShare;
  const hedgeEffect = priceEffect - market; // price difference on locked volume (should be ~ hedge vs budget price)

  const explanation = [];
  const say = (v, pos, neg) => Math.abs(v) >= 1 && explanation.push(`${v > 0 ? pos : neg} (${v > 0 ? '+' : ''}€${round2(v)})`);
  say(weather, 'Colder/warmer than normal raised consumption', 'Milder weather than normal lowered consumption');
  say(usage, 'Higher usage than budgeted', 'Lower usage than budgeted');
  say(market, 'Market prices above budget on the open position', 'Market prices below budget on the open position');
  say(hedgeEffect, 'Hedged price above budget price', 'Hedged price below budget price');

  // The same story in volume: how much more/less was used, and how much of that the weather explains.
  const weatherVol = Pb ? weather / Pb : 0;
  const volumeExplanation = [];
  const sayV = (v, pos, neg) => Math.abs(v) >= 0.05 && volumeExplanation.push(`${v > 0 ? pos : neg} (${v > 0 ? '+' : ''}${round2(v)} ${m.unit || 'MWh'})`);
  sayV(weatherVol, 'Colder/warmer than normal', 'Milder weather than normal');
  sayV((Va - Vb) - weatherVol, 'Higher usage than budgeted', 'Lower usage than budgeted');

  return {
    month: m.month, utility: m.utility,
    volume: {
      unit: m.unit || 'MWh', budget: round2(Vb), actual: round2(Va), hedged: round2(hedgedVol === Infinity ? 0 : hedgedVol),
      variance: round2(Va - Vb), effects: { weather: round2(weatherVol), usage: round2((Va - Vb) - weatherVol) }, explanation: volumeExplanation,
    },
    budget: round2(budgetCost), advance: round2(advance), actual: round2(actualCost),
    hedged: { volume: hedgedVol, price: hedgedPrice, share: Va > 0 ? round2(hedgedVol / Va) : 0 },
    variance: round2(actualCost - budgetCost),
    advanceGap: round2(advance - actualCost), // + = over-advanced (refund expected)
    effects: { weather: round2(weather), usage: round2(usage), market: round2(market), hedge: round2(hedgeEffect) },
    explanation,
    actualSource: m.actual?.source || null,
  };
}

/** Year-to-date roll-up for one utility. */
export function budgetSummary(months) {
  const rows = months.map(monthVariance);
  const sum = (k) => round2(rows.reduce((s, r) => s + (r[k] || 0), 0));
  const eff = (k) => round2(rows.reduce((s, r) => s + (r.effects[k] || 0), 0));
  const vsum = (k) => round2(rows.reduce((s, r) => s + (r.volume[k] || 0), 0));
  return {
    rows,
    volumeTotals: {
      unit: rows[0]?.volume.unit || 'MWh', budget: vsum('budget'), actual: vsum('actual'), hedged: vsum('hedged'), variance: vsum('variance'),
      effects: { weather: round2(rows.reduce((s, r) => s + r.volume.effects.weather, 0)), usage: round2(rows.reduce((s, r) => s + r.volume.effects.usage, 0)) },
    },
    totals: {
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

const num = (x) => (x == null || Number.isNaN(Number(x)) ? 0 : Number(x));
