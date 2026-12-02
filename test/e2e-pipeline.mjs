// End-to-end against a real database, with the model call replaced by canned
// extractions (everything AFTER the model is real: persistence, site matching,
// risk, obligations, invoice verification, comparison, notifications).
//   docker compose ... run --rm -v "$PWD/test:/app/test" procure node test/e2e-pipeline.mjs
import assert from 'node:assert/strict';
import { initDb, Customer, Site, Contract, Obligation, Invoice, Notification, Document } from '../src/db/models.js';
import { ingest } from '../src/ingest/pipeline.js';
import * as insights from '../src/services/insights.js';
import { DocumentExtraction } from '../src/llm/schemas.js';

await initDb({ owner: false });
// Fresh customer/site per run so earlier runs' rows don't leak into assertions.
const tag = Date.now().toString().slice(-6);
const EAN = `5414488${tag.padStart(11, '0')}`;
const cust = await Customer.create({ name: `E2E Bakery ${tag}`, folder: `E2E Bakery ${tag}` });
const site = await Site.create({ name: `E2E Gent ${tag}`, CustomerId: cust.id, eanCodes: [EAN] });

const blank = { language: 'nl', parties: [], siteHints: [EAN], contract: null, invoice: null, advance: null, receipt: null, bankStatement: null, asset: null, works: null, customFields: [], warnings: [] };
const terms = (supplier, price, extra = {}) => ({
  reference: null, utility: 'electricity', supplier, offeredAt: '2026-10-01', validUntil: '2027-01-31', signedAt: null,
  startDate: '2027-01-01', endDate: '2027-12-31', autoRenewal: false, renewalTermMonths: null, noticePeriodDays: 60,
  earlyTerminationFee: null, unilateralPriceChange: false, takeOrPay: false, contractedVolumeMWh: 120, contractedVolumeM3: null,
  volumeTolerancePct: 20, capacityKVA: null, eanCodes: [EAN],
  priceComponents: [{ name: 'Energy', kind: 'fixed', unit: 'EUR/MWh', unitPrice: price, index: null, coefficient: null, adder: null, volumeShare: null, formula: null }],
  hedges: [], priceFixWindows: [], paymentTermsDays: 30, advanceAmount: null, advanceFrequency: null, slaTerms: null, keyTerms: [], otherObligations: [], clauses: [], ...extra,
});
const fake = (x) => async () => ({ extraction: DocumentExtraction.parse({ ...blank, ...x }), model: 'canned' });

const run = Date.now();
const docs = [
  { docType: 'offer', industry: 'electricity', confidence: 0.95, title: 'Offer A', summary: 'A', documentDate: '2026-10-01', contract: terms('Alpha Energie', 92) },
  { docType: 'offer', industry: 'electricity', confidence: 0.95, title: 'Offer B', summary: 'B', documentDate: '2026-10-20', contract: terms('Beta Power', 104, { autoRenewal: true, unilateralPriceChange: true }) },
  { docType: 'contract', industry: 'electricity', confidence: 0.97, title: 'Current contract', summary: 'C', documentDate: '2025-12-01', contract: terms(`Gamma Stroom ${tag}`, 110, { startDate: '2026-01-01', endDate: '2027-02-28', autoRenewal: true, noticePeriodDays: 90, clauses: [
    { type: 'volume_tolerance', article: 'Art. 6.1', excerpt: 'De afname mag maximaal 10% afwijken van het geschatte jaarverbruik; daarbuiten wordt een toeslag van 15 EUR/MWh aangerekend.', summary: 'Volume may deviate at most 10% before a surcharge applies.', value: '±10%' },
    { type: 'exclusivity', article: 'Art. 3', excerpt: 'De klant betrekt gedurende de looptijd alle elektriciteit voor het leveringspunt exclusief bij de leverancier.', summary: 'All electricity for the site must be bought from this supplier.', value: null },
    { type: 'auto_renewal', article: 'Art. 11', excerpt: 'Het contract wordt stilzwijgend verlengd met 12 maanden.', summary: 'Renews tacitly for 12 months.', value: '12 months' },
    { type: 'notice_period', article: 'Art. 11.2', excerpt: 'Opzeg per aangetekend schrijven minstens 3 maanden voor de einddatum.', summary: 'Notice 3 months before the end date.', value: '3 months' },
    { type: 'governing_law', article: 'Art. 15', excerpt: 'Dit contract is onderworpen aan het Belgisch recht.', summary: 'Belgian law applies.', value: 'Belgian law' },
  ] }) },
  { docType: 'invoice', industry: 'electricity', confidence: 0.96, title: 'Invoice Oct', summary: 'I', documentDate: '2026-11-05', invoice: {
    number: `E2E-${run}`, supplier: `Gamma Stroom ${tag}`, utility: 'electricity', issuedAt: '2026-11-05', dueAt: '2026-12-05', periodStart: '2026-10-01', periodEnd: '2026-10-31',
    eanCodes: [EAN], meterReadings: [],
    lines: [{ description: 'Energy', category: 'energy', quantity: 10000, unit: 'kWh', unitPrice: 0.115, amount: 1150, vatRate: 21 },
      { description: 'Fixed fee', category: 'fees', quantity: 1, unit: 'month', unitPrice: 10, amount: 12, vatRate: 21 }],
    totalExclVat: 1162, vatAmount: 244.02, totalInclVat: 1406.02, advancesDeducted: null, isSettlement: false } },
];
const out = [];
for (const [i, d] of docs.entries()) {
  out.push(await ingest(Buffer.from(`e2e ${run} ${i}`), { fileName: `${d.title}.pdf`, mime: 'application/pdf', source: 'api', customerId: cust.id }, { extractor: fake(d) }));
}
assert.deepEqual(out.map((o) => o.outcome), ['extracted', 'extracted', 'extracted', 'extracted']);
assert.ok(out.every((o) => o.document.SiteId === site.id), 'site matched by EAN');
const dup = await ingest(Buffer.from(`e2e ${run} 0`), { fileName: 'again.pdf', mime: 'application/pdf' }, { extractor: fake(docs[0]) });
assert.equal(dup.outcome, 'duplicate');

const cmp = await insights.offerComparison({ siteId: site.id, utility: 'electricity' });
assert.equal(cmp.best.supplier, 'Alpha Energie');
console.log('comparison:', cmp.rows.map((r) => `${r.supplier} €${r.annualCost} risk ${r.risk.score} total ${r.total}`).join(' | '));

const contract = await Contract.findOne({ where: { kind: 'contract', SupplierId: out[2].record.SupplierId } });
const obl = await Obligation.findAll({ where: { ContractId: contract.id } });
assert.ok(obl.find((o) => o.kind === 'notice_deadline' && o.dueDate === '2026-11-30'));
assert.equal(contract.clauseRisks.length, 5, 'every clause scored');
assert.ok(contract.clauseRisks.some((c) => c.type === 'exclusivity' && c.score === 7 && c.why && c.ask));
assert.ok(contract.riskFactors.some((f) => f.key === 'clause_exclusivity'), 'exclusivity feeds the overall risk');

const inv = await Invoice.findByPk(out[3].record.id);
assert.equal(inv.ContractId, contract.id);
// No EMS measurement in this environment → arithmetic/price checks only.
const codes = inv.verification.lines.flatMap((l) => l.issues.map((x) => x.code)).sort();
assert.deepEqual(codes, ['arithmetic', 'not_in_contract', 'price'], 'the fee line has no basis in this contract');
console.log('invoice:', inv.verificationStatus, inv.verification.summary);

const rec = await insights.recommendation({ siteId: site.id, utility: 'electricity' });
assert.ok(rec.recommendations.some((r) => /Best current offer/.test(r.action)));
const notes = await Notification.count();
assert.ok(notes >= 4, `notifications created: ${notes}`);
const ren = await insights.renewals({ horizonDays: 365 });
assert.ok(ren.some((r) => r.supplier === `Gamma Stroom ${tag}`));
// A failed read (reader down) must be retried when the same file arrives again, not "duplicate".
const retryBuf = Buffer.from(`retry ${run}`);
const down = async () => { const e = new Error('Ollama unreachable'); e.code = 'unavailable'; throw e; };
assert.equal((await ingest(retryBuf, { fileName: 'r.pdf', mime: 'application/pdf', customerId: cust.id }, { extractor: down })).outcome, 'failed');
const receiptX = { docType: 'receipt', industry: 'other', confidence: 0.9, title: 'Brico receipt', summary: 'R', documentDate: '2026-11-21',
  receipt: { vendor: 'Brico', purchasedAt: '2026-11-21', items: [], totalInclVat: 91.98, vatAmount: 15.96 } };
const again = await ingest(retryBuf, { fileName: 'r.pdf', mime: 'application/pdf', customerId: cust.id }, { extractor: fake(receiptX) });
assert.equal(again.outcome, 'extracted', 'failed document is retried');
assert.equal((await ingest(retryBuf, { fileName: 'r.pdf', mime: 'application/pdf' }, { extractor: fake(receiptX) })).outcome, 'duplicate');

// The same offer in a DIFFERENT file (e-mailed PDF + a scan) is a copy, not a second offer.
const offersBefore = await Contract.count({ where: { kind: 'offer', SiteId: site.id } });
const copy = await ingest(Buffer.from(`scan of offer A ${run}`), { fileName: 'Offer A scan.pdf', mime: 'application/pdf', customerId: cust.id }, { extractor: fake(docs[0]) });
assert.equal(copy.outcome, 'duplicate');
assert.equal(await Contract.count({ where: { kind: 'offer', SiteId: site.id } }), offersBefore, 'no second offer');
assert.match(copy.document.extraction.warnings.at(-1), /filed as a copy/);
// …but a re-issued offer with a different price IS a new offer.
const reissued = { ...docs[0], documentDate: '2026-11-15', contract: terms('Alpha Energie', 89, { offeredAt: '2026-11-15' }) };
assert.equal((await ingest(Buffer.from(`offer A v2 ${run}`), { fileName: 'Offer A v2.pdf', mime: 'application/pdf', customerId: cust.id }, { extractor: fake(reissued) })).outcome, 'extracted');
assert.equal(await Contract.count({ where: { kind: 'offer', SiteId: site.id } }), offersBefore + 1);

console.log(`ok: ${await Document.count()} documents, ${notes} notifications, ${rec.recommendations.length} recommendations`);
process.exit(0);
