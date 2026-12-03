// Procurement recommendations: when to buy, what structure (fixed / indexed /
// split / clicks), and for how long — from the energy intelligence the EMS
// already holds: forward-curve trend, volatility, the site's measured profile
// and planned investments (PV, BESS, heat pump, EV fleet change the volume and
// the shape you are buying), and the existing contract position.

import { round2 } from './pricing.js';
import { renewalTimeframe } from './obligations.js';

/**
 * @param {object} ctx {
 *   now, contract (current), utility,
 *   market: { forwardCurve: [{product:'CAL-27', price}], spot30dAvg, volatility (annualised 0..1), trend30dPct },
 *   site:   { annualMWh, flexibleSharePct, profile:'baseload'|'daytime'|'heating' },
 *   investments: [{ kind:'pv'|'bess'|'heatpump'|'ev', commissioning:'2027-03', annualMWhDelta }],
 *   offers: comparison result from compareOffers (optional)
 * }
 */
export function recommendProcurement(ctx) {
  const now = ctx.now ? new Date(ctx.now) : new Date();
  const recs = [];
  // intel: what the advice is based on — site (EMS measurements), market, contract, offers.
  const r = (priority, action, why, evidence = {}, intel = []) => recs.push({ priority, action, why, evidence, intel });
  const m = ctx.market || {};
  const site = ctx.site || {};

  // Volume outlook after planned investments.
  const delta = (ctx.investments || []).reduce((s, i) => s + (i.annualMWhDelta || 0), 0);
  const futureMWh = Math.max(0, (site.annualMWh || 0) + delta);
  if (site.annualMWh && Math.abs(delta) / site.annualMWh > 0.1) {
    r('high', `Contract ${round2(futureMWh)} MWh/yr, not ${round2(site.annualMWh)}`,
      `Planned investments change annual volume by ${delta > 0 ? '+' : ''}${round2(delta)} MWh (${Math.round((delta / site.annualMWh) * 100)}%). Buying today's volume would breach the tolerance band.`,
      { investments: ctx.investments }, ['site']);
  }

  // Structure: flexible sites (BESS / EV / heat-pump steering) capture value on
  // dynamic tariffs; inflexible baseload with high volatility should lock.
  const flex = site.flexibleSharePct ?? 0;
  // Day-to-day swing of day-ahead prices; older snapshots only carry the annualised figure.
  const daily = m.dailyVolatility ?? (m.volatility != null ? m.volatility / Math.sqrt(365) : 0.06);
  if (flex >= 25) {
    r('medium', 'Prefer a dynamic (day-ahead indexed) tariff for the flexible share',
      `${flex}% of consumption is steerable by the EMS; it earns the spread only on an indexed price. Fix the rest.`,
      { flexibleSharePct: flex }, ['site', 'market']);
  } else if (daily > 0.1) {
    r('medium', 'Lock a fixed price for most of the volume (≥ 70%)',
      `Day-ahead prices swung ${Math.round(daily * 100)}% a day on average over the last 30 days, and the site has little flexibility to absorb price spikes.`, { dailyVolatility: daily }, ['market', 'site']);
  } else {
    r('low', 'Split: fix 50–70%, index the remainder', `Day-ahead prices moved ${Math.round(daily * 100)}% a day on average; a split structure limits regret either way.`, { dailyVolatility: daily }, ['market']);
  }

  // Timing from forward-curve trend and contango/backwardation.
  const curve = (m.forwardCurve || []).filter((p) => p.price != null);
  if (curve.length >= 2) {
    const front = curve[0].price, back = curve.at(-1).price;
    const slope = (back - front) / front;
    if (m.trend30dPct != null && m.trend30dPct < -5) {
      r('medium', 'Buy in tranches (clicks) rather than all at once',
        `Forwards fell ${Math.abs(m.trend30dPct).toFixed(1)}% over 30 days; tranching keeps upside if the fall continues.`, { trend30dPct: m.trend30dPct }, ['market']);
    } else if (m.trend30dPct != null && m.trend30dPct > 5) {
      r('high', 'Fix the near-term year now',
        `Forwards rose ${m.trend30dPct.toFixed(1)}% over 30 days; waiting has been costing money.`, { trend30dPct: m.trend30dPct }, ['market']);
    }
    if (slope < -0.08) r('low', `Prefer a shorter tenor (${curve[0].product})`, `Curve is in backwardation (${Math.round(slope * 100)}% from ${curve[0].product} to ${curve.at(-1).product}): later years are cheaper.`, { curve }, ['market']);
    if (slope > 0.08) r('low', `Consider a longer tenor up to ${curve.at(-1).product}`, `Curve is in contango (+${Math.round(slope * 100)}%): locking later years now is cheaper than expected spot.`, { curve }, ['market']);
  }

  // Renewal urgency from the current contract.
  if (ctx.contract) {
    const [t] = renewalTimeframe([ctx.contract], now, 730);
    if (t && t.daysToNotice <= 120) {
      r(t.daysToNotice <= 30 ? 'high' : 'medium', `Decide on renewal of ${t.supplier || 'current contract'} before ${t.noticeDeadline}`,
        `${t.daysToNotice} days to the notice deadline${t.autoRenewal ? '; it renews tacitly otherwise' : ''}.`, t, ['contract']);
    }
  }

  // Best offer on the table.
  if (ctx.offers?.best) {
    r('medium', `Best current offer: ${ctx.offers.best.supplier}`, ctx.offers.best.why, { spreadEur: ctx.offers.spread }, ['offers']);
  }

  const order = { high: 0, medium: 1, low: 2 };
  return { generatedAt: now.toISOString(), utility: ctx.utility, futureAnnualMWh: round2(futureMWh), recommendations: recs.sort((a, b) => order[a.priority] - order[b.priority]) };
}
