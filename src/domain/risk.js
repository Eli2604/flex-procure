// Contract risk scoring. 0 = benign, 100 = act now. Each factor contributes a
// bounded number of points and carries a sentence an operator can read, because
// a bare score is unactionable ("62 — why?") and the reasons are what procurement
// actually forwards to a customer.

import { indexedShare } from './pricing.js';
import { scoreClauses } from './clauses.js';
import { contractDates } from './obligations.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * @param {object} c   contract/offer terms as extracted (see llm/schemas.js)
 * @param {object} ctx { now, marketVolatility (0..1, annualised), siteVolumeMWh }
 */
export function scoreContractRisk(c, ctx = {}) {
  const now = ctx.now ? new Date(ctx.now) : new Date();
  const factors = [];
  const add = (key, points, reason) => points > 0 && factors.push({ key, points: Math.round(points), reason });

  // 1. Price exposure: indexed share × market volatility.
  const share = indexedShare(c.priceComponents || []);
  const vol = ctx.marketVolatility ?? 0.35;
  add('price_exposure', 30 * share * Math.min(1, vol / 0.5),
    `${Math.round(share * 100)}% of the volume is indexed; market volatility ${Math.round(vol * 100)}%.`);

  // 2. Volume obligations: take-or-pay or narrow tolerance band.
  const tol = c.volumeTolerancePct;
  if (c.takeOrPay) add('take_or_pay', 15, 'Take-or-pay clause: unused volume is still invoiced.');
  if (tol != null && tol < 20) add('volume_tolerance', (20 - tol) * 0.75,
    `Volume tolerance only ±${tol}%; deviations are penalised.`);
  if (ctx.siteVolumeMWh && c.contractedVolumeMWh) {
    const dev = Math.abs(ctx.siteVolumeMWh - c.contractedVolumeMWh) / c.contractedVolumeMWh;
    if (tol != null && dev * 100 > tol) add('volume_mismatch', 15,
      `Measured usage deviates ${Math.round(dev * 100)}% from the contracted volume (tolerance ±${tol}%).`);
  }

  // 3. Renewal trap: tacit renewal with a notice deadline coming up.
  if (c.autoRenewal) {
    const dates = contractDates(c, now);
    const end = dates.end ? new Date(dates.end) : null;
    if (end) {
      const deadline = new Date(dates.noticeDeadline || dates.end);
      const days = Math.round((deadline - now) / DAY);
      if (days < 0 && end > now) add('renewal_missed', 20, 'Notice deadline has passed; the contract will renew tacitly.');
      else if (days <= 90) add('renewal_due', 20 - Math.max(0, days) / 6,
        `Tacit renewal: notice must be given within ${days} days.`);
      else add('auto_renewal', 4, 'Contract renews tacitly unless terminated.');
    } else add('auto_renewal', 6, 'Tacit renewal and no end date extracted.');
  }

  // 4. Termination cost.
  if (c.earlyTerminationFee) add('termination_fee', 8, `Early termination fee: ${c.earlyTerminationFee}.`);

  // 5. Unilateral price-change clause.
  if (c.unilateralPriceChange) add('unilateral_change', 10, 'Supplier may change prices unilaterally.');

  // 6. Duration lock-in beyond 3 years.
  if (c.startDate && c.endDate) {
    const years = (new Date(c.endDate) - new Date(c.startDate)) / (365.25 * DAY);
    if (years > 3) add('long_lock_in', Math.min(8, (years - 3) * 3), `Long lock-in of ${years.toFixed(1)} years.`);
  }

  // 7. Clause-level findings the structured terms don't already cover.
  for (const cl of scoreClauses(c.clauses || [])) {
    if (['exclusivity', 'uncapped_liability', 'non_compete', 'penalty', 'volume_commitment'].includes(cl.type) && cl.score >= 6
      && !factors.some((f) => f.key === `clause_${cl.type}`)) {
      add(`clause_${cl.type}`, cl.score, `${cl.label}${cl.article ? ` (${cl.article})` : ''}: ${cl.why}`);
    }
  }

  // 8. Missing terms: extraction gaps are a risk in their own right.
  const missing = ['endDate', 'priceComponents', 'supplier'].filter((k) =>
    c[k] == null || (Array.isArray(c[k]) && c[k].length === 0));
  if (missing.length) add('missing_terms', 4 * missing.length, `Not found in the document: ${missing.join(', ')}.`);

  const score = Math.min(100, factors.reduce((s, f) => s + f.points, 0));
  return { score, level: score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low', factors: factors.sort((a, b) => b.points - a.points) };
}
