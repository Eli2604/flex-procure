// Supplier performance scorecard, built from facts the system already records:
// invoice verification outcomes, invoice timeliness, disputes, offer
// competitiveness and response time to requests for quotation.

import { round2 } from './pricing.js';

/**
 * @param {object} f {
 *   invoices: [{ verification:{status, impact}, issuedAt, periodEnd, dueDays }],
 *   disputes: [{ openedAt, resolvedAt, outcome }],
 *   offers:   [{ perMWh, marketBestPerMWh, requestedAt, offeredAt }]
 * }
 */
export function supplierScorecard(name, f = {}) {
  const inv = f.invoices || [];
  const verified = inv.filter((i) => i.verification && i.verification.status !== 'unverified');
  const accurate = verified.filter((i) => i.verification.status === 'ok').length;
  const accuracy = verified.length ? accurate / verified.length : null;
  const overbilled = round2(verified.reduce((s, i) => s + Math.max(0, i.verification.impact || 0), 0));

  // Timeliness: invoice issued within 30 days of period end.
  const timed = inv.filter((i) => i.issuedAt && i.periodEnd);
  const onTime = timed.filter((i) => (new Date(i.issuedAt) - new Date(i.periodEnd)) / 864e5 <= 30).length;
  const timeliness = timed.length ? onTime / timed.length : null;

  const disputes = f.disputes || [];
  const resolved = disputes.filter((d) => d.resolvedAt);
  const avgResolutionDays = resolved.length
    ? round2(resolved.reduce((s, d) => s + (new Date(d.resolvedAt) - new Date(d.openedAt)) / 864e5, 0) / resolved.length) : null;

  const offers = (f.offers || []).filter((o) => o.perMWh && o.marketBestPerMWh);
  const competitiveness = offers.length
    ? offers.reduce((s, o) => s + Math.max(0, 1 - (o.perMWh - o.marketBestPerMWh) / o.marketBestPerMWh), 0) / offers.length : null;
  const rfq = (f.offers || []).filter((o) => o.requestedAt && o.offeredAt);
  const avgResponseDays = rfq.length
    ? round2(rfq.reduce((s, o) => s + (new Date(o.offeredAt) - new Date(o.requestedAt)) / 864e5, 0) / rfq.length) : null;
  const responsiveness = avgResponseDays == null ? null : Math.max(0, 1 - avgResponseDays / 30);

  const parts = [
    [accuracy, 0.35], [timeliness, 0.15], [competitiveness, 0.3], [responsiveness, 0.1],
    [disputes.length ? Math.max(0, 1 - disputes.length / Math.max(1, inv.length)) : null, 0.1],
  ].filter(([v]) => v != null);
  const wsum = parts.reduce((s, [, w]) => s + w, 0);
  const score = wsum ? Math.round((100 * parts.reduce((s, [v, w]) => s + v * w, 0)) / wsum) : null;

  return {
    supplier: name, score,
    metrics: {
      invoiceAccuracy: pct(accuracy), invoicesVerified: verified.length, overbilledEur: overbilled,
      timeliness: pct(timeliness), disputes: disputes.length, avgResolutionDays,
      competitiveness: pct(competitiveness), avgResponseDays,
    },
  };
}

const pct = (x) => (x == null ? null : Math.round(x * 100));
