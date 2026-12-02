// Invoice verification, LINE BY LINE: for every billed line, what it should
// have been (quantity, unit price, amount) and on what basis — EMS-measured
// volume × the contract formula, a monthly fee × months in the period, a
// capacity charge — and the difference. Lines with no contract basis are
// flagged; contract items that were never billed are listed as missing.
// "The invoice is €312 too high" is not actionable; "line 3 bills 41.2 MWh,
// EMS measured 38.9 MWh" is the sentence that goes into the dispute.

import { energyPricePerMWh, round2, UNITS } from './pricing.js';

export const TOLERANCE = Object.freeze({ volumePct: 2, pricePct: 1, amountEur: 0.05 });
const REGULATED = new Set(['network', 'taxes', 'vat']);

/**
 * @param {object} invoice   { id, periodStart, periodEnd, lines:[{description, category, quantity, unit, unitPrice, amount, vatRate}], totalExclVat, vatAmount, totalInclVat, advancesDeducted }
 * @param {object} expected  { measuredMWh, contractComponents, capacityKVA, indices, advancesPaid, previousInvoices }
 */
export function verifyInvoice(invoice, expected = {}, tol = TOLERANCE) {
  const comps = expected.contractComponents || [];
  const months = monthsIn(invoice.periodStart, invoice.periodEnd);
  const energyComps = comps.filter((c) => c.unit === UNITS.EUR_PER_MWH || c.unit === UNITS.EUR_PER_KWH);
  const energyLines = (invoice.lines || []).filter((l) => l.category === 'energy');
  const used = new Set();

  const lines = (invoice.lines || []).map((l, i) => {
    const issues = [];
    let exp = null;
    // 1. Arithmetic: quantity × unit price = amount.
    if (l.quantity != null && l.unitPrice != null && l.amount != null) {
      const calc = l.quantity * l.unitPrice;
      if (Math.abs(calc - l.amount) > Math.max(tol.amountEur, Math.abs(calc) * 0.001)) {
        issues.push({ code: 'arithmetic', message: `${l.quantity} × ${l.unitPrice} = ${round2(calc)}, billed ${l.amount}`, delta: round2(l.amount - calc) });
      }
    }
    // 2. Expected value from the contract and the EMS.
    if (l.category === 'energy') {
      const comp = matchComponent(l, energyComps);
      if (comp) used.add(comp);
      const mwh = toMWh(l.quantity, l.unit);
      const billedPrice = perMWh(l.unitPrice, l.unit);
      const expPrice = comp ? energyPricePerMWh(comp, expected.indices || {}) : null;
      // Measured volume can only be compared per line when there is one energy line;
      // with peak/off-peak lines the SUM is checked below.
      const meas = energyLines.length === 1 ? expected.measuredMWh ?? null : null;
      exp = {
        quantity: meas != null ? fromMWh(meas, l.unit) : null,
        unitPrice: expPrice != null ? fromPerMWh(expPrice, l.unit) : null,
        basis: [meas != null ? 'EMS-measured volume' : null, comp ? `contract: ${comp.name || comp.kind}${comp.kind === 'indexed' ? ` (${comp.index})` : ''}` : null].filter(Boolean).join(' × ') || null,
      };
      if (meas != null && mwh != null && meas > 0) {
        const devPct = ((mwh - meas) / meas) * 100;
        if (Math.abs(devPct) > tol.volumePct) {
          issues.push({ code: 'volume', message: `Billed ${round3(mwh)} MWh, EMS measured ${round3(meas)} MWh (${sign(devPct)}${devPct.toFixed(1)}%)`,
            delta: billedPrice != null ? round2((mwh - meas) * billedPrice) : null });
        }
      }
      if (expPrice != null && billedPrice != null && expPrice > 0) {
        const devPct = ((billedPrice - expPrice) / expPrice) * 100;
        if (Math.abs(devPct) > tol.pricePct) {
          issues.push({ code: 'price', message: `Unit price ${round2(billedPrice)} €/MWh, contract gives ${round2(expPrice)} €/MWh (${sign(devPct)}${devPct.toFixed(1)}%)`,
            delta: mwh != null ? round2((billedPrice - expPrice) * mwh) : null });
        }
      }
      if (!comp && comps.length) issues.push({ code: 'not_in_contract', message: 'No energy price in the contract matches this line' });
    } else if (REGULATED.has(l.category)) {
      exp = { basis: 'regulated tariff — not checked against the contract' };
    } else {
      const comp = matchFee(l, comps.filter((c) => !used.has(c) && !energyComps.includes(c)));
      if (comp) {
        used.add(comp);
        const amt = feeAmount(comp, months, expected.capacityKVA);
        exp = { quantity: comp.unit === UNITS.EUR_PER_MONTH ? round2(months) : null, unitPrice: comp.unitPrice ?? null, amount: amt, basis: `contract: ${comp.name} (${comp.unit})` };
        if (amt != null && l.amount != null && Math.abs(l.amount - amt) > Math.max(0.5, Math.abs(amt) * 0.01)) {
          issues.push({ code: 'fee', message: `Billed ${l.amount}, contract gives ${amt} for ${round2(months)} month(s)`, delta: round2(l.amount - amt) });
        }
      } else if (l.category !== 'discount' && l.category !== 'advance_settlement' && comps.length) {
        issues.push({ code: 'not_in_contract', message: 'Not a charge in the contract — ask what it is', delta: l.amount ?? null });
      }
    }
    if (exp && exp.amount == null && exp.unitPrice != null) {
      if (exp.quantity != null) exp.amount = round2(exp.quantity * exp.unitPrice);
      else if (l.quantity != null) {
        // No measurement for this line: still price the BILLED volume at the contract price.
        exp.amount = round2(l.quantity * exp.unitPrice);
        exp.basis = `${exp.basis} · at billed volume (no EMS measurement for this line)`;
      }
    }
    // 3. VAT sanity: Belgian rates.
    if (l.vatRate != null && ![0, 6, 12, 21].includes(Number(l.vatRate))) issues.push({ code: 'vat_rate', message: `Unusual VAT rate ${l.vatRate}%` });

    const status = issues.length ? 'differs'
      : REGULATED.has(l.category) ? 'not_checked'
        : exp?.basis ? 'ok' : (expected.measuredMWh == null && l.category === 'energy' ? 'unverified' : 'ok');
    const delta = exp?.amount != null && l.amount != null ? round2(l.amount - exp.amount) : null;
    return { index: i, ...l, expected: exp, delta, status, issues };
  });

  const findings = [];
  // Several energy lines (peak/off-peak): their SUM against the measurement.
  if (energyLines.length > 1 && expected.measuredMWh != null) {
    const sum = energyLines.reduce((s, l) => s + (toMWh(l.quantity, l.unit) || 0), 0);
    const devPct = ((sum - expected.measuredMWh) / expected.measuredMWh) * 100;
    if (Math.abs(devPct) > tol.volumePct) {
      const avg = energyLines.reduce((s, l) => s + (perMWh(l.unitPrice, l.unit) || 0), 0) / energyLines.length;
      findings.push({ code: 'volume', message: `Energy lines bill ${round3(sum)} MWh in total, EMS measured ${round3(expected.measuredMWh)} MWh (${sign(devPct)}${devPct.toFixed(1)}%)`, delta: round2((sum - expected.measuredMWh) * avg) });
    }
  }
  // Contract items never billed.
  const missing = comps.filter((c) => !used.has(c) && c.unit !== UNITS.PERCENT && c.kind !== 'tax' && c.kind !== 'network')
    .map((c) => ({ name: c.name, unit: c.unit, expectedAmount: feeAmount(c, months, expected.capacityKVA) }));
  if (missing.length) findings.push({ code: 'missing', message: `In the contract but not billed: ${missing.map((m) => m.name).join(', ')}`, missing });

  const sumLines = (invoice.lines || []).reduce((s, l) => s + (Number(l.amount) || 0), 0);
  if (invoice.totalExclVat != null && Math.abs(sumLines - invoice.totalExclVat) > 0.05) {
    findings.push({ code: 'total', message: `Lines sum to ${round2(sumLines)}, invoice total excl. VAT ${invoice.totalExclVat}`, delta: round2(invoice.totalExclVat - sumLines) });
  }
  if (invoice.totalExclVat != null && invoice.vatAmount != null && invoice.totalInclVat != null) {
    const calc = invoice.totalExclVat + invoice.vatAmount;
    if (Math.abs(calc - invoice.totalInclVat) > 0.05) findings.push({ code: 'total_vat', message: `Excl. VAT + VAT = ${round2(calc)}, billed ${invoice.totalInclVat}`, delta: round2(invoice.totalInclVat - calc) });
  }
  if (expected.advancesPaid != null && invoice.advancesDeducted != null && Math.abs(expected.advancesPaid - invoice.advancesDeducted) > 0.5) {
    findings.push({ code: 'advances', message: `Advances paid ${round2(expected.advancesPaid)}, deducted ${round2(invoice.advancesDeducted)}`, delta: round2(expected.advancesPaid - invoice.advancesDeducted) });
  }
  for (const p of expected.previousInvoices || []) {
    if (p.id !== invoice.id && overlaps(p, invoice)) findings.push({ code: 'overlap', message: `Period overlaps invoice ${p.number || p.id} (${p.periodStart} → ${p.periodEnd})` });
  }

  const differing = lines.filter((l) => l.status === 'differs');
  const impact = round2([...differing.flatMap((l) => l.issues), ...findings].reduce((s, x) => s + (x.delta || 0), 0));
  const counts = lines.reduce((m, l) => ({ ...m, [l.status]: (m[l.status] || 0) + 1 }), {});
  return {
    status: differing.length || findings.length ? 'differs' : (expected.measuredMWh == null ? 'unverified' : 'ok'),
    lines, findings, impact, counts, months: round2(months),
    summary: differing.length || findings.length
      ? `${differing.length} of ${lines.length} line(s) differ${findings.length ? `, ${findings.length} other finding(s)` : ''}; estimated impact €${impact}.`
      : expected.measuredMWh == null ? 'No EMS measurement for this period; prices, fees and arithmetic were checked.' : 'Every line matches the EMS measurement and the contract.',
  };
}

function matchComponent(line, comps) {
  if (comps.length <= 1) return comps[0] || null;
  const d = (line.description || '').toLowerCase();
  const peak = /peak|piek|jour|day|dag/.test(d);
  return comps.find((c) => c.name && d.includes(c.name.toLowerCase()))
    || comps.find((c) => /peak|piek|jour|day|dag/.test((c.name || '').toLowerCase()) === peak) || comps[0];
}
function matchFee(line, comps) {
  const d = (line.description || '').toLowerCase();
  const words = (s) => (s || '').toLowerCase().split(/[^a-zà-ÿ0-9]+/).filter((w) => w.length > 3);
  return comps.find((c) => c.name && d.includes(c.name.toLowerCase()))
    || comps.find((c) => words(c.name).some((w) => d.includes(w))) || null;
}
function feeAmount(c, months, kva) {
  if (c.unitPrice == null) return null;
  switch (c.unit) {
    case UNITS.EUR_PER_MONTH: return round2(c.unitPrice * months);
    case UNITS.EUR_PER_YEAR: return round2((c.unitPrice * months) / 12);
    case UNITS.EUR_PER_KVA_YEAR: return kva ? round2((c.unitPrice * kva * months) / 12) : null;
    case UNITS.EUR_FLAT: return round2(c.unitPrice);
    default: return null;
  }
}
/** Calendar months in [s, e] inclusive; a partial month counts by its own days (Oct 1–31 = 1, not 1.02). */
function monthsIn(s, e) {
  if (!s || !e) return 1;
  const a = new Date(`${String(s).slice(0, 10)}T00:00:00Z`); const b = new Date(`${String(e).slice(0, 10)}T00:00:00Z`);
  if (b < a) return 0;
  let total = 0;
  for (let y = a.getUTCFullYear(), m = a.getUTCMonth(); Date.UTC(y, m, 1) <= +b; m === 11 ? (y++, m = 0) : m++) {
    const first = Date.UTC(y, m, 1); const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const from = Math.max(first, +a); const to = Math.min(Date.UTC(y, m, dim), +b);
    total += ((to - from) / 864e5 + 1) / dim;
  }
  return total;
}
const toMWh = (q, unit) => { if (q == null) return null; const u = (unit || '').toLowerCase(); return u === 'mwh' ? q : u === 'kwh' ? q / 1000 : u === 'wh' ? q / 1e6 : null; };
const fromMWh = (mwh, unit) => { const u = (unit || '').toLowerCase(); return round3(u === 'kwh' ? mwh * 1000 : mwh); };
const perMWh = (p, unit) => { if (p == null) return null; const u = (unit || '').toLowerCase(); return u === 'kwh' ? p * 1000 : u === 'mwh' ? p : null; };
const fromPerMWh = (p, unit) => { const u = (unit || '').toLowerCase(); return u === 'kwh' ? Math.round((p / 1000) * 1e5) / 1e5 : round2(p); };
const overlaps = (a, b) => new Date(a.periodStart) < new Date(b.periodEnd) && new Date(b.periodStart) < new Date(a.periodEnd);
const round3 = (x) => Math.round(x * 1000) / 1000;
const sign = (x) => (x > 0 ? '+' : '');
