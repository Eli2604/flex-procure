import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyInvoice } from '../src/domain/invoices.js';
import { scoreClauses } from '../src/domain/clauses.js';
import { scoreContractRisk } from '../src/domain/risk.js';

const contract = [
  { name: 'Energie piek', kind: 'fixed', unit: 'EUR/MWh', unitPrice: 110 },
  { name: 'Energie dal', kind: 'fixed', unit: 'EUR/MWh', unitPrice: 80 },
  { name: 'Vaste vergoeding', kind: 'fee', unit: 'EUR/month', unitPrice: 15 },
  { name: 'Capaciteitsvergoeding', kind: 'fee', unit: 'EUR/kVA/year', unitPrice: 12 },
];

test('invoice: every line gets an expected value, a basis and a delta', () => {
  const r = verifyInvoice({
    periodStart: '2026-10-01', periodEnd: '2026-10-31',
    lines: [
      { description: 'Energie piek', category: 'energy', quantity: 22000, unit: 'kWh', unitPrice: 0.11, amount: 2420 },
      { description: 'Energie dal', category: 'energy', quantity: 18000, unit: 'kWh', unitPrice: 0.085, amount: 1530 },
      { description: 'Vaste vergoeding oktober', category: 'fees', quantity: 1, unit: 'month', unitPrice: 15, amount: 15 },
      { description: 'Distributie Fluvius', category: 'network', quantity: 40000, unit: 'kWh', unitPrice: 0.05, amount: 2000 },
      { description: 'Administratiekost', category: 'fees', quantity: 1, unit: null, unitPrice: 25, amount: 25 },
    ],
  }, { measuredMWh: 38, contractComponents: contract, capacityKVA: 100 });

  const [peak, dal, fee, net, admin] = r.lines;
  assert.equal(peak.status, 'ok');
  assert.equal(peak.expected.unitPrice, 0.11);
  assert.match(peak.expected.basis, /Energie piek/);
  assert.equal(dal.status, 'differs');
  assert.equal(dal.issues[0].code, 'price');
  assert.equal(dal.expected.unitPrice, 0.08);
  assert.equal(fee.status, 'ok');
  assert.equal(fee.expected.amount, 15);
  assert.equal(net.status, 'not_checked', 'regulated lines are not judged against the contract');
  assert.equal(admin.issues[0].code, 'not_in_contract');
  // Two energy lines: the SUM is compared with the measurement.
  assert.ok(r.findings.some((f) => f.code === 'volume' && /40 MWh in total/.test(f.message)));
  // Capacity charge is in the contract but was never billed.
  const missing = r.findings.find((f) => f.code === 'missing');
  assert.equal(missing.missing[0].name, 'Capaciteitsvergoeding');
  assert.equal(missing.missing[0].expectedAmount, 100); // 12 €/kVA/yr × 100 kVA × 1 month
  assert.deepEqual(r.counts, { ok: 2, differs: 2, not_checked: 1 });
});

test('clauses: scored from the customer view, value-sensitive, sorted by exposure', () => {
  const s = scoreClauses([
    { type: 'volume_tolerance', article: 'Art. 5', excerpt: 'Tolerantie +/- 5%', summary: 'x', value: '±5%' },
    { type: 'volume_tolerance', article: 'Art. 5b', excerpt: '', summary: 'x', value: '±25%' },
    { type: 'notice_period', article: 'Art. 9', excerpt: '', summary: 'x', value: '6 months' },
    { type: 'confidentiality', article: 'Art. 12', excerpt: '', summary: 'x', value: null },
    { type: 'governing_law', article: 'Art. 14', excerpt: 'Belgisch recht', summary: 'x', value: 'Belgian law' },
  ]);
  assert.equal(s[0].type, 'volume_tolerance'); assert.equal(s[0].score, 9); assert.equal(s[0].severity, 'high');
  assert.equal(s.find((c) => c.article === 'Art. 5b').score, 4);
  assert.equal(s.find((c) => c.type === 'notice_period').score, 8);
  assert.equal(s.find((c) => c.type === 'governing_law').score, 1);
  for (const c of s) { assert.ok(c.why.length > 20); assert.ok(c.ask.length > 5); }
});

test('risk: exclusivity clause surfaces as a risk factor', () => {
  const r = scoreContractRisk({ supplier: 'X', priceComponents: [{ kind: 'fixed', unit: 'EUR/MWh', unitPrice: 90 }], endDate: '2030-01-01',
    clauses: [{ type: 'exclusivity', article: 'Art. 3', excerpt: 'exclusief', summary: 'Only buy from supplier', value: null }] }, { now: '2026-12-01' });
  assert.ok(r.factors.some((f) => f.key === 'clause_exclusivity' && /Art\. 3/.test(f.reason)));
});

test('invoice: without a measurement the billed volume is priced at the contract price', () => {
  const r = verifyInvoice({ periodStart: '2026-10-01', periodEnd: '2026-10-31',
    lines: [{ description: 'Energy', category: 'energy', quantity: 10000, unit: 'kWh', unitPrice: 0.115, amount: 1150 }] },
  { measuredMWh: null, contractComponents: [{ name: 'Energy', kind: 'fixed', unit: 'EUR/MWh', unitPrice: 110 }] });
  const l = r.lines[0];
  assert.equal(l.expected.amount, 1100);
  assert.equal(l.delta, 50);
  assert.match(l.expected.basis, /at billed volume/);
});
