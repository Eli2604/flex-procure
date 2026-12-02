// Invoice verification: what the EMS measured and the contract says, against
// what the supplier billed. Output is per line, because "the invoice is €312
// too high" is not actionable and "line 3 bills 41.2 MWh, EMS measured 38.9 MWh"
// is the sentence that goes into the dispute.

import { energyPricePerMWh, round2 } from './pricing.js';

export const TOLERANCE = Object.freeze({ volumePct: 2, pricePct: 1, amountEur: 0.05 });

/**
 * @param {object} invoice   { id, periodStart, periodEnd, lines:[{description, category, quantity, unit, unitPrice, amount, vatRate}], totalExclVat, vatAmount, totalInclVat, advancesDeducted }
 * @param {object} expected  { measuredMWh, measuredM3, contractComponents, indices, advancesPaid, previousInvoices:[{periodStart, periodEnd, id}] }
 */
export function verifyInvoice(invoice, expected = {}, tol = TOLERANCE) {
  const findings = [];
  const lines = (invoice.lines || []).map((l, i) => {
    const issues = [];
    // Arithmetic: quantity × unit price = amount.
    if (l.quantity != null && l.unitPrice != null && l.amount != null) {
      const calc = l.quantity * l.unitPrice;
      if (Math.abs(calc - l.amount) > Math.max(tol.amountEur, Math.abs(calc) * 0.001)) {
        issues.push({ code: 'arithmetic', message: `${l.quantity} × ${l.unitPrice} = ${round2(calc)}, billed ${l.amount}`, delta: round2(l.amount - calc) });
      }
    }
    // Energy volume vs EMS measurement.
    if (l.category === 'energy' && l.quantity != null) {
      const mwh = toMWh(l.quantity, l.unit);
      const meas = mwh != null ? expected.measuredMWh : null;
      if (meas != null && meas > 0) {
        const devPct = ((mwh - meas) / meas) * 100;
        if (Math.abs(devPct) > tol.volumePct) {
          const price = l.unitPrice != null ? perMWh(l.unitPrice, l.unit) : null;
          issues.push({
            code: 'volume', message: `Billed ${round3(mwh)} MWh, EMS measured ${round3(meas)} MWh (${devPct > 0 ? '+' : ''}${devPct.toFixed(1)}%)`,
            delta: price != null ? round2((mwh - meas) * price) : null,
          });
        }
      }
      // Unit price vs contract formula.
      const comp = matchComponent(l, expected.contractComponents);
      if (comp && l.unitPrice != null) {
        const exp = energyPricePerMWh(comp, expected.indices || {});
        const billed = perMWh(l.unitPrice, l.unit);
        if (exp != null && billed != null && exp > 0) {
          const devPct = ((billed - exp) / exp) * 100;
          if (Math.abs(devPct) > tol.pricePct) {
            issues.push({
              code: 'price', message: `Unit price ${round2(billed)} €/MWh, contract formula gives ${round2(exp)} €/MWh (${devPct > 0 ? '+' : ''}${devPct.toFixed(1)}%)`,
              delta: mwh != null ? round2((billed - exp) * mwh) : null,
            });
          }
        }
      }
    }
    // VAT sanity: Belgian rates.
    if (l.vatRate != null && ![0, 6, 12, 21].includes(Number(l.vatRate))) {
      issues.push({ code: 'vat_rate', message: `Unusual VAT rate ${l.vatRate}%` });
    }
    return { index: i, ...l, status: issues.length ? 'differs' : 'ok', issues };
  });

  // Totals.
  const sumLines = (invoice.lines || []).reduce((s, l) => s + (Number(l.amount) || 0), 0);
  if (invoice.totalExclVat != null && Math.abs(sumLines - invoice.totalExclVat) > 0.05) {
    findings.push({ code: 'total', message: `Lines sum to ${round2(sumLines)}, invoice total excl. VAT ${invoice.totalExclVat}`, delta: round2(invoice.totalExclVat - sumLines) });
  }
  if (invoice.totalExclVat != null && invoice.vatAmount != null && invoice.totalInclVat != null) {
    const calc = invoice.totalExclVat + invoice.vatAmount;
    if (Math.abs(calc - invoice.totalInclVat) > 0.05) findings.push({ code: 'total_vat', message: `Excl. VAT + VAT = ${round2(calc)}, billed ${invoice.totalInclVat}`, delta: round2(invoice.totalInclVat - calc) });
  }
  // Advances: the settlement must deduct what was paid.
  if (expected.advancesPaid != null && invoice.advancesDeducted != null && Math.abs(expected.advancesPaid - invoice.advancesDeducted) > 0.5) {
    findings.push({ code: 'advances', message: `Advances paid ${round2(expected.advancesPaid)}, deducted ${round2(invoice.advancesDeducted)}`, delta: round2(expected.advancesPaid - invoice.advancesDeducted) });
  }
  // Overlapping periods = double billing.
  for (const p of expected.previousInvoices || []) {
    if (p.id !== invoice.id && overlaps(p, invoice)) {
      findings.push({ code: 'overlap', message: `Period overlaps invoice ${p.number || p.id} (${p.periodStart} → ${p.periodEnd})` });
    }
  }

  const differing = lines.filter((l) => l.status === 'differs');
  const impact = round2([...differing.flatMap((l) => l.issues), ...findings].reduce((s, x) => s + (x.delta || 0), 0));
  return {
    status: differing.length || findings.length ? 'differs' : (expected.measuredMWh == null ? 'unverified' : 'ok'),
    lines, findings, impact,
    summary: differing.length || findings.length
      ? `${differing.length} line(s) and ${findings.length} total(s) differ; estimated impact €${impact}.`
      : expected.measuredMWh == null ? 'No EMS measurement for this period; only arithmetic was checked.' : 'Invoice matches EMS measurement and contract.',
  };
}

function matchComponent(line, comps = []) {
  const energy = (comps || []).filter((c) => c.unit === 'EUR/MWh' || c.unit === 'EUR/kWh');
  if (energy.length <= 1) return energy[0] || null;
  const d = (line.description || '').toLowerCase();
  return energy.find((c) => c.name && d.includes(c.name.toLowerCase())) ||
    energy.find((c) => /peak|piek|jour|day/.test(d) === /peak|piek|jour|day/.test((c.name || '').toLowerCase())) || energy[0];
}

const toMWh = (q, unit) => {
  const u = (unit || '').toLowerCase();
  if (u === 'mwh') return q;
  if (u === 'kwh') return q / 1000;
  if (u === 'wh') return q / 1e6;
  return null;
};
const perMWh = (p, unit) => {
  const u = (unit || '').toLowerCase();
  if (u === 'kwh') return p * 1000;
  if (u === 'mwh') return p;
  return null;
};
const overlaps = (a, b) => new Date(a.periodStart) < new Date(b.periodEnd) && new Date(b.periodStart) < new Date(a.periodEnd);
const round3 = (x) => Math.round(x * 1000) / 1000;
