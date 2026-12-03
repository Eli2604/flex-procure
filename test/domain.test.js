import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costOf, energyPricePerMWh, indexedShare } from '../src/domain/pricing.js';
import { scoreContractRisk } from '../src/domain/risk.js';
import { compareOffers, offersForPeriod } from '../src/domain/offers.js';
import { deriveObligations, dueReminders, renewalTimeframe } from '../src/domain/obligations.js';
import { verifyInvoice } from '../src/domain/invoices.js';
import { monthVariance, budgetSummary, suggestAdvance } from '../src/domain/budget.js';
import { supplierScorecard } from '../src/domain/suppliers.js';
import { recommendProcurement } from '../src/domain/recommendations.js';
import { resolveRecipients } from '../src/notify/index.js';

const fixed = (p) => ({ name: 'Energy', kind: 'fixed', unit: 'EUR/MWh', unitPrice: p });
const indexed = (coef, adder, unit = 'EUR/MWh') => ({ name: 'Energy', kind: 'indexed', unit, index: 'EPEX_DA', coefficient: coef, adder });

test('pricing: fixed, indexed and kWh-unit adders normalise to EUR/MWh', () => {
  assert.equal(energyPricePerMWh(fixed(100)), 100);
  assert.equal(energyPricePerMWh(indexed(1, 5), { EPEX_DA: 80 }), 85);
  // 0.1 × index(c€/kWh-ish) + 0.012 EUR/kWh adder → adder becomes 12 EUR/MWh
  assert.equal(energyPricePerMWh(indexed(1, 0.012, 'EUR/kWh'), { EPEX_DA: 80 }), 92);
  assert.equal(energyPricePerMWh(indexed(1, 5), {}), null, 'missing index → cannot price, not zero');
});

test('pricing: costOf sums energy, monthly, capacity and percentage surcharges', () => {
  const r = costOf([
    fixed(100),
    { name: 'Fee', unit: 'EUR/month', unitPrice: 10 },
    { name: 'Cap', unit: 'EUR/kVA/year', unitPrice: 2 },
    { name: 'Balancing', unit: '%', unitPrice: 1 },
  ], { volumeMWh: 50, months: 12, capacityKVA: 100 });
  // 5000 + 120 + 200 = 5320 ; +1% = 5373.2
  assert.equal(r.total, 5373.2);
  assert.equal(r.unpriced.length, 0);
  assert.equal(indexedShare([fixed(1), { ...indexed(1, 0), volumeShare: 1 }]), 0.5);
});

test('risk: tacit renewal close to notice deadline and indexed exposure score high', () => {
  const now = '2026-12-01';
  const c = { supplier: 'X', priceComponents: [indexed(1, 5)], autoRenewal: true, endDate: '2027-03-01', noticePeriodDays: 60, takeOrPay: true, volumeTolerancePct: 5, unilateralPriceChange: true };
  const r = scoreContractRisk(c, { now, marketVolatility: 0.5 });
  assert.ok(r.score >= 60, `score ${r.score}`);
  assert.equal(r.level, 'high');
  assert.ok(r.factors.some((f) => f.key === 'renewal_due'));
  const safe = scoreContractRisk({ supplier: 'Y', priceComponents: [fixed(90)], startDate: '2026-01-01', endDate: '2027-12-31', autoRenewal: false }, { now });
  assert.equal(safe.level, 'low');
});

test('offers: cheapest low-risk offer wins; unpriced offer gets no price credit', () => {
  const base = { startDate: '2027-01-01', endDate: '2027-12-31', autoRenewal: false, supplier: '' };
  const offers = [
    { ...base, id: 1, supplier: 'A', priceComponents: [fixed(95)], offeredAt: '2026-10-01' },
    { ...base, id: 2, supplier: 'B', priceComponents: [fixed(110)], offeredAt: '2026-10-15' },
    { ...base, id: 3, supplier: 'C', priceComponents: [indexed(1, 4)], offeredAt: '2026-11-01' }, // index missing
  ];
  const r = compareOffers(offers, { volumeMWhPerYear: 100, now: '2026-12-01' });
  assert.equal(r.best.supplier, 'A');
  assert.equal(r.spread, 1500);
  const c = r.rows.find((x) => x.id === 3);
  assert.equal(c.scores.price, 0);
  assert.deepEqual(c.unpriced, ['Energy']);
  const withIdx = compareOffers(offers, { volumeMWhPerYear: 100, indices: { EPEX_DA: 80 } });
  assert.equal(withIdx.rows.find((x) => x.id === 3).annualCost, 8400);
  assert.equal(offersForPeriod(offers, '2027-06-01', '2027-06-30').length, 3);
  assert.equal(offersForPeriod(offers, '2028-06-01', '2028-06-30').length, 0);
});

test('obligations: notice deadline derived and reminders fire on schedule', () => {
  const o = deriveObligations({ id: 7, supplier: 'Engie', endDate: '2027-12-31', noticePeriodDays: 90, autoRenewal: true });
  const notice = o.find((x) => x.kind === 'notice_deadline');
  assert.equal(notice.dueDate, '2027-10-02');
  assert.ok(o.some((x) => x.kind === 'renewal_window'));
  const fired = dueReminders([{ ...notice, id: 1 }], new Date('2027-09-02T10:00:00Z'));
  assert.equal(fired[0].daysLeft, 30);
  assert.equal(dueReminders([{ ...notice, id: 1 }], new Date('2027-09-03')).length, 0);
  const r = renewalTimeframe([{ id: 1, supplier: 'E', endDate: '2027-06-30', noticePeriodDays: 30 }], new Date('2027-01-01'));
  assert.equal(r[0].daysToNotice, 150);
});

test('invoice verification: volume, price, arithmetic and overlap findings', () => {
  const inv = {
    id: 2, periodStart: '2026-10-01', periodEnd: '2026-10-31',
    lines: [
      { description: 'Energy', category: 'energy', quantity: 41200, unit: 'kWh', unitPrice: 0.1, amount: 4120 },
      { description: 'Fixed fee', category: 'fees', quantity: 1, unitPrice: 10, amount: 12 },
    ],
    totalExclVat: 4132,
  };
  const r = verifyInvoice(inv, {
    measuredMWh: 38.9, contractComponents: [fixed(95)], indices: {},
    previousInvoices: [{ id: 1, periodStart: '2026-10-15', periodEnd: '2026-11-15' }],
  });
  assert.equal(r.status, 'differs');
  const energy = r.lines[0];
  assert.deepEqual(energy.issues.map((i) => i.code).sort(), ['price', 'volume']);
  assert.equal(energy.issues.find((i) => i.code === 'volume').delta, 230); // 2.3 MWh × 100 €/MWh
  assert.equal(r.lines[1].issues[0].code, 'arithmetic');
  assert.ok(r.findings.some((f) => f.code === 'overlap'));
  const ok = verifyInvoice({ lines: [{ category: 'energy', quantity: 10, unit: 'MWh', unitPrice: 95, amount: 950 }], totalExclVat: 950 }, { measuredMWh: 10, contractComponents: [fixed(95)] });
  assert.equal(ok.status, 'ok');
});

test('budget: price and volume effects add up to the variance', () => {
  const input = {
    month: '2026-01', utility: 'gas', budget: { volume: 100, price: 40 }, advance: { amount: 4500 },
    actual: { volume: 120, price: 45 }, hedge: { volume: 60, price: 38 }, degreeDays: { actual: 400, normal: 350 }, weatherSensitivity: 0.8,
  };
  const m = monthVariance(input);
  assert.equal(m.variance, 1400);
  const sum = m.effects.weather + m.effects.usage + m.effects.market + m.effects.hedge;
  assert.ok(Math.abs(sum - m.variance) < 0.02, `effects ${sum} vs ${m.variance}`);
  assert.ok(m.effects.weather > 0, 'colder month → positive weather effect');
  assert.equal(m.advanceGap, -900);
  const s = budgetSummary([input, { ...input, month: '2026-02' }]);
  assert.equal(s.totals.variance, 2800);
  assert.equal(suggestAdvance(s, 30000, 10), 3180);
});

test('supplier scorecard and recommendation basics', () => {
  const s = supplierScorecard('A', { invoices: [{ verification: { status: 'ok' } }, { verification: { status: 'differs', impact: 120 } }] });
  assert.equal(s.metrics.invoiceAccuracy, 50);
  assert.equal(s.metrics.overbilledEur, 120);
  const r = recommendProcurement({
    now: '2026-12-01', market: { volatility: 0.5, trend30dPct: 8, forwardCurve: [{ product: 'CAL-27', price: 90 }, { product: 'CAL-29', price: 70 }] },
    site: { annualMWh: 500, flexibleSharePct: 10 }, investments: [{ kind: 'pv', annualMWhDelta: -120 }],
    contract: { id: 1, supplier: 'E', endDate: '2027-02-28', noticePeriodDays: 60, autoRenewal: true },
  });
  assert.equal(r.futureAnnualMWh, 380);
  assert.equal(r.recommendations[0].priority, 'high');
  assert.ok(r.recommendations.some((x) => /tenor/.test(x.action)));
});

test('notification routing honours roles, doc-type filters and customer scope', () => {
  const users = [
    { id: 1, roles: ['procurement'] }, { id: 2, roles: ['finance'] }, { id: 3, roles: ['commercial'], customerIds: [9] },
    { id: 4, roles: ['admin'], channels: { email: false } }, { id: 5, roles: ['procurement'], docTypes: ['invoice'] },
  ];
  const ids = resolveRecipients(users, { kind: 'offer', customerId: 5 }).map((r) => r.user.id);
  assert.deepEqual(ids, [1, 4]);
  assert.equal(resolveRecipients(users, { kind: 'offer' }).find((r) => r.user.id === 4).channels.email, false);
});

test('offers: a re-issued offer supersedes the earlier one from the same supplier', async () => {
  const { latestPerSupplier } = await import('../src/domain/offers.js');
  const p = { startDate: '2027-01-01', endDate: '2027-12-31' };
  const { current, superseded } = latestPerSupplier([
    { id: 1, supplier: 'Alpha', offeredAt: '2026-10-01', ...p },
    { id: 2, supplier: 'Beta', offeredAt: '2026-10-05', ...p },
    { id: 3, supplier: 'alpha', offeredAt: '2026-11-15', ...p }, // re-issue, case differs
    { id: 4, supplier: 'Alpha', offeredAt: '2026-11-20', startDate: '2029-01-01', endDate: '2029-12-31' }, // other period: separate
  ]);
  assert.deepEqual(current.map((o) => o.id).sort(), [2, 3, 4]);
  assert.deepEqual(superseded.map((o) => [o.id, o.supersededBy]), [[1, 3]]);
});

test('budget: the volume view adds up and splits weather from usage', () => {
  const m = monthVariance({ month: '2026-01', utility: 'gas', budget: { volume: 100, price: 40 }, actual: { volume: 120, price: 45 },
    hedge: { volume: 60, price: 38 }, degreeDays: { actual: 400, normal: 350 }, weatherSensitivity: 0.8 });
  assert.equal(m.volume.variance, 20);
  assert.equal(m.volume.hedged, 60);
  assert.ok(Math.abs(m.volume.effects.weather + m.volume.effects.usage - 20) < 0.02);
  assert.equal(m.volume.effects.weather, 12); // 96 MWh weather-sensitive × (1 − 350/400)
  const s = budgetSummary([{ month: '2026-01', budget: { volume: 100, price: 40 }, actual: { volume: 120, price: 45 } }, { month: '2026-02', budget: { volume: 80, price: 40 }, actual: { volume: 70, price: 45 } }]);
  assert.equal(s.volumeTotals.variance, 10);
});

test('budget: no budget means no variance, not "everything is variance"', () => {
  const m = monthVariance({ month: '2026-10', utility: 'electricity', actual: { volume: 0.04, price: 1731 } });
  assert.equal(m.budget, null);
  assert.equal(m.variance, null);
  assert.equal(m.effects.market, null);
  assert.equal(m.actual, 69.24);
  assert.equal(m.volume.actual, 0.04); // 40 kWh survives rounding
  const s = budgetSummary([{ month: '2026-10', actual: { volume: 0.04, price: 1731 } }]);
  assert.equal(s.totals.hasBudget, false);
  assert.equal(s.totals.variance, null);
  assert.equal(s.totals.actual, 69.24);
});

test('budget: the volume view compares against the contracted volume and its tolerance', () => {
  const m = monthVariance({ month: '2026-01', budget: { volume: 100, price: 40 }, actual: { volume: 130, price: 40 }, contracted: { volume: 110, tolerancePct: 10 } });
  assert.equal(m.volume.reference, 'contracted');
  assert.equal(m.volume.contracted, 110);
  assert.equal(m.volume.variance, 20);
  assert.ok(m.volume.explanation.some((x) => /tolerance/.test(x)));
  assert.equal(m.variance, 1200); // the € view still compares against the budget
});

test('budget: months without an actual are planned, not under-spent; no advances, no top-up', () => {
  const s = budgetSummary([
    { month: '2026-10', budget: { volume: 30, price: 100 }, actual: { volume: 30, price: 100 } },
    { month: '2026-11', budget: { volume: 30, price: 100 } },
  ]);
  assert.equal(s.totals.budget, 3000); // year-to-date: only the month with an actual
  assert.equal(s.totals.plannedYear, 6000);
  assert.equal(s.totals.variance, 0);
  assert.equal(s.totals.advanceGap, null);
  assert.equal(s.rows[1].variance, null);
  assert.equal(s.rows[1].volume.variance, null);
});

test('contract dates: end from term, tacit renewal rolls on, notice in calendar months', async () => {
  const { contractDates, addMonths, withoutEndDate } = await import('../src/domain/obligations.js');
  assert.equal(addMonths('2027-01-31', 1).toISOString().slice(0, 10), '2027-02-28');
  // No end date: start + 36 months − 1 day.
  let d = contractDates({ startDate: '2025-01-01', termMonths: 36 }, new Date('2026-01-01'));
  assert.equal(d.end, '2027-12-31'); assert.match(d.sources.end, /calculated/);
  // Only a signature date: that is the start.
  d = contractDates({ signedAt: '2025-03-15', termMonths: 12 }, new Date('2025-06-01'));
  assert.equal(d.end, '2026-03-14'); assert.match(d.sources.start, /signature/);
  // Notice "3 months before the end" counts calendar months, not 90 days.
  d = contractDates({ endDate: '2027-12-31', noticePeriodMonths: 3 }, new Date('2027-01-01'));
  assert.equal(d.noticeDeadline, '2027-09-30');
  // Tacit renewal by 12 months: an end in the past moves to the current period.
  d = contractDates({ endDate: '2025-12-31', autoRenewal: true, renewalTermMonths: 12, noticePeriodDays: 30 }, new Date('2027-03-01'));
  assert.equal(d.end, '2027-12-31'); assert.equal(d.renewals, 2); assert.equal(d.noticeDeadline, '2027-12-01');
  // Tender lead: settings default, contract override.
  assert.equal(contractDates({ endDate: '2027-12-31' }, new Date('2027-01-01'), { tenderLeadMonths: 6 }).tenderStart, '2027-06-30');
  assert.equal(contractDates({ endDate: '2027-12-31', tenderLeadMonths: 3 }, new Date('2027-01-01'), { tenderLeadMonths: 6 }).tenderStart, '2027-09-30');
  // Neither end nor term: listed, not lost.
  assert.equal(withoutEndDate([{ id: 4, supplier: 'X' }]).length, 1);
  const r = renewalTimeframe([{ id: 1, supplier: 'E', endDate: '2025-06-30', autoRenewal: true, renewalTermMonths: 12, noticePeriodMonths: 1 }], new Date('2026-05-01'));
  assert.equal(r[0].endDate, '2026-06-30'); assert.equal(r[0].noticeDeadline, '2026-05-31'); assert.equal(r[0].renewals, 1);
});

test('quotes: risk from advance, warranty, install and clauses; ranked per kW against budget', async () => {
  const { compareQuotes, advanceShare, scoreQuoteRisk } = await import('../src/domain/quotes.js');
  assert.equal(advanceShare('40% at order, 60% at commissioning'), 40);
  assert.equal(advanceShare('30% bij bestelling'), 30);
  const now = new Date('2026-12-03');
  const safe = { id: 1, kind: 'equipment', supplier: 'Safe', total: 231000, warrantyMonths: 60, paymentTerms: '20% at order', includesInstallation: true, deliveryDate: '2027-04-30', items: [{ ratedKw: 200, quantity: 1 }], clauses: [] };
  const cheap = { id: 2, kind: 'equipment', supplier: 'Cheap', total: 167500, warrantyMonths: 12, paymentTerms: '50% at order', includesInstallation: false, items: [{ ratedKw: 200, quantity: 1 }],
    clauses: [{ type: 'price_revision', excerpt: 'Prijzen onder voorbehoud', summary: 'price may change' }] };
  assert.ok(scoreQuoteRisk(cheap, { now }).score > scoreQuoteRisk(safe, { now }).score);
  const r = compareQuotes([safe, cheap], { budget: 200000, now });
  assert.equal(r.basis, 'perKw');
  assert.equal(r.rows.find((x) => x.id === 2).vsBudget, -32500);
  assert.equal(r.best.supplier, 'Safe');
  assert.equal(r.cheapest.supplier, 'Cheap');
});

test('advice: tagged with its intel; supplier record, volume fit, claims and quotes', async () => {
  const A = await import('../src/domain/advice.js');
  const card = { supplier: 'V', score: 52, metrics: { invoiceAccuracy: 70, invoicesVerified: 10, overbilledEur: 812, disputes: 0 } };
  assert.equal(A.supplierNote('V', card).level, 'poor');
  assert.equal(A.supplierNote('X', null).level, 'unknown');
  const fit = A.offerAdvice({ c: { supplierName: 'V', kind: 'offer', terms: { contractedVolumeMWh: 600, volumeTolerancePct: 10 }, clauseRisks: [] }, profile: { annualMWh: 436 }, card });
  const vol = fit.find((x) => /Volume doesn't fit/.test(x.title));
  assert.equal(vol.priority, 'high'); assert.deepEqual(vol.intel, ['site', 'contract']);
  const inv = A.invoicesAdvice({ invoices: [{ supplierName: 'V', verificationStatus: 'differs', verification: { impact: 120 } }, { supplierName: 'V', verificationStatus: 'differs', verification: { impact: 80 } }, { supplierName: 'V', verificationStatus: 'ok' }] });
  assert.match(inv[0].title, /Claim €\s?200 back on 2 invoices/);
  assert.ok(inv.some((x) => /2 of 3 invoices wrong/.test(x.title)));
  assert.ok(A.suppliersAdvice({ cards: [card] }).some((x) => /V: claim back/.test(x.title)));
  assert.ok(!A.suppliersAdvice({ cards: [{ ...card, score: 79 }] }).some((x) => /Invite/.test(x.title)));
});
