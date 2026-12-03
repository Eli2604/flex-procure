// Fills a DEMO database with dummy documents, through the real pipeline: only the model
// call is replaced by canned extractions, so registration, site matching, risk and clause
// scoring, obligations, invoice verification against the (demo) EMS, comparison and
// notifications all run exactly as in production. Run inside the demo web container:
//   docker exec -i flex-procure-demo-procure-1 node tools/demo/seed.mjs
// Refuses to run unless EMS_MCP_TOKEN is the demo token, so it can't land in a real install.
import { initDb, Customer, Site, BudgetLine, Document, sequelize } from '../../src/db/models.js';
import { ingest } from '../../src/ingest/pipeline.js';
import { syncSites } from '../../src/jobs/worker.js';
import { DocumentExtraction } from '../../src/llm/schemas.js';
import { EAN, TOKEN, measuredKwh, months, UNIT_PRICE } from './data.mjs';

if (process.env.EMS_MCP_TOKEN !== TOKEN) { console.error('Not the demo stack (EMS_MCP_TOKEN is not the demo token) — refusing to seed.'); process.exit(1); }
await initDb({ owner: false });
if (await Document.count()) { console.log('Demo database already seeded — nothing to do.'); process.exit(0); }

console.log('[seed] sites from the demo EMS:', await syncSites());
const site = async (ean) => (await Site.findAll()).find((s) => (s.eanCodes || []).includes(ean));
const brewhouse = await site(EAN.brewhouse), warehouse = await site(EAN.warehouse), depot = await site(EAN.depot);
const dekade = await Customer.findByPk(brewhouse.CustomerId), kade7 = await Customer.findByPk(depot.CustomerId);

// ── building blocks ──
const blank = { language: 'nl', parties: [], siteHints: [], contract: null, invoice: null, advance: null, receipt: null, bankStatement: null, asset: null, works: null, equipment: null, customFields: [], warnings: [] };
const energy = (price) => ({ name: 'Energie', kind: 'fixed', unit: 'EUR/MWh', unitPrice: price, index: null, coefficient: null, adder: null, volumeShare: null, formula: null });
const fee = (name, eurMonth) => ({ name, kind: 'fee', unit: 'EUR/month', unitPrice: eurMonth, index: null, coefficient: null, adder: null, volumeShare: null, formula: null });
const terms = (supplier, ean, x) => ({
  reference: null, utility: 'electricity', supplier, offeredAt: null, validUntil: null, signedAt: null,
  startDate: null, endDate: null, autoRenewal: false, termMonths: null, renewalTermMonths: null, noticePeriodDays: 60, noticePeriodMonths: null,
  earlyTerminationFee: null, unilateralPriceChange: false, takeOrPay: false, contractedVolumeMWh: null, contractedVolumeM3: null,
  volumeTolerancePct: null, capacityKVA: null, eanCodes: [ean], priceComponents: [], hedges: [], priceFixWindows: [],
  paymentTermsDays: 30, advanceAmount: null, advanceFrequency: null, slaTerms: null, keyTerms: [], otherObligations: [], clauses: [], ...x,
});
const clause = (type, article, excerpt, summary, value = null) => ({ type, article, excerpt, summary, value });

const docs = [];
const add = (customer, fileName, x) => docs.push({ customer, fileName, x: { ...blank, confidence: 0.95, ...x } });

// ── Antwerpen brewhouse: the current contract, renewal offers, ten months of invoices ──
add(dekade, 'Voltara - leveringscontract elektriciteit 2025-2027.pdf', {
  docType: 'contract', industry: 'electricity', title: 'Voltara Energie electricity contract 2025–2027', documentDate: '2025-01-20', siteHints: [EAN.brewhouse],
  summary: 'Fixed-price supply for the Antwerpen brewhouse until February 2027. Renews tacitly unless cancelled two months ahead.',
  contract: terms('Voltara Energie', EAN.brewhouse, {
    signedAt: '2025-01-20', startDate: '2025-03-01', endDate: '2027-02-28', autoRenewal: true, renewalTermMonths: 12, noticePeriodDays: 60,
    contractedVolumeMWh: 840, volumeTolerancePct: 10, unilateralPriceChange: true, paymentTermsDays: 14,
    priceComponents: [energy(UNIT_PRICE[9003]), fee('Vaste vergoeding', 15)],
    keyTerms: ['Fixed price 118 €/MWh', 'Volume ±10% of 420 MWh/yr', 'Tacit renewal 12 months'],
    clauses: [
      clause('volume_tolerance', 'Art. 6.1', 'Afwijkingen van meer dan 10% op het jaarverbruik worden aangerekend aan 15 EUR/MWh.', 'More than 10% off the annual volume costs 15 €/MWh extra.', '±10%'),
      clause('auto_renewal', 'Art. 11', 'Het contract wordt stilzwijgend verlengd met telkens 12 maanden.', 'Renews tacitly for 12 months at a time.', '12 months'),
      clause('notice_period', 'Art. 11.2', 'Opzeg per aangetekend schrijven uiterlijk 2 maanden voor de einddatum.', 'Notice by registered letter 2 months before the end date.', '2 months'),
      clause('unilateral_price_change', 'Art. 8.4', 'De leverancier kan de vaste vergoeding aanpassen mits 1 maand voorafgaande kennisgeving.', 'The supplier may change the fixed fee with one month\'s notice.', null),
      clause('payment_terms', 'Art. 9', 'Facturen zijn betaalbaar binnen 14 dagen.', 'Invoices due within 14 days.', '14 days'),
      clause('liability_cap', 'Art. 13', 'De aansprakelijkheid van de leverancier is beperkt tot het bedrag van één maandfactuur.', 'Supplier liability capped at one monthly invoice.', '1 month'),
      clause('governing_law', 'Art. 16', 'Dit contract is onderworpen aan het Belgisch recht.', 'Belgian law applies.', 'Belgian law'),
    ],
  }),
});
const offer = (fileName, supplier, offeredAt, x, extra = {}) => add(dekade, fileName, {
  docType: 'offer', industry: 'electricity', title: `${supplier} electricity offer 2027–2029`, documentDate: offeredAt, siteHints: [EAN.brewhouse],
  summary: `${supplier} offers supply for the Antwerpen brewhouse from March 2027 for 24 months.`, ...extra,
  contract: terms(supplier, EAN.brewhouse, { offeredAt, validUntil: '2027-01-15', startDate: '2027-03-01', endDate: '2029-02-28', contractedVolumeMWh: 880, ...x }),
});
offer('Voltara - verlengingsvoorstel.pdf', 'Voltara Energie', '2026-10-01', { autoRenewal: true, renewalTermMonths: 12, volumeTolerancePct: 10, unilateralPriceChange: true, priceComponents: [energy(112), fee('Vaste vergoeding', 15)],
  clauses: [clause('auto_renewal', 'Art. 11', 'Stilzwijgende verlenging met 12 maanden.', 'Renews tacitly for 12 months.', '12 months'), clause('unilateral_price_change', 'Art. 8.4', 'Aanpassing vaste vergoeding mits 1 maand kennisgeving.', 'Fee may change with one month\'s notice.')] });
offer('Voltara - herwerkt voorstel nov.pdf', 'Voltara Energie', '2026-11-12', { autoRenewal: true, renewalTermMonths: 12, volumeTolerancePct: 10, unilateralPriceChange: true, priceComponents: [energy(106), fee('Vaste vergoeding', 15)],
  clauses: [clause('auto_renewal', 'Art. 11', 'Stilzwijgende verlenging met 12 maanden.', 'Renews tacitly for 12 months.', '12 months'), clause('unilateral_price_change', 'Art. 8.4', 'Aanpassing vaste vergoeding mits 1 maand kennisgeving.', 'Fee may change with one month\'s notice.')] });
offer('Nordwind Power - offerte.pdf', 'Nordwind Power', '2026-10-20', {
  autoRenewal: true, renewalTermMonths: 24, unilateralPriceChange: true, takeOrPay: true, volumeTolerancePct: 5, earlyTerminationFee: '6 months of estimated consumption',
  priceComponents: [energy(99), fee('Abonnement', 25)],
  clauses: [
    clause('volume_commitment', 'Art. 4', 'De klant verbindt zich tot afname van minstens 95% van het contractvolume (take-or-pay).', 'Take-or-pay: at least 95% of the volume is paid for, used or not.', '95%'),
    clause('early_termination_fee', 'Art. 12', 'Bij vroegtijdige beëindiging is een vergoeding verschuldigd gelijk aan 6 maanden geschat verbruik.', 'Leaving early costs six months of estimated consumption.', '6 months'),
    clause('auto_renewal', 'Art. 11', 'Stilzwijgende verlenging met 24 maanden.', 'Renews tacitly for 24 months.', '24 months'),
    clause('exclusivity', 'Art. 3', 'Alle elektriciteit voor het leveringspunt wordt exclusief bij Nordwind Power afgenomen.', 'All electricity for the site must come from Nordwind Power.'),
  ] });
offer('Helios Stroom - offerte De Kade.pdf', 'Helios Stroom', '2026-11-05', {
  noticePeriodDays: 30, volumeTolerancePct: 20, priceComponents: [energy(99.5), fee('Vaste vergoeding', 12)],
  clauses: [clause('volume_tolerance', 'Art. 5', 'Een afwijking tot 20% van het geschatte volume is toegestaan zonder toeslag.', '±20% volume without surcharge.', '±20%'),
    clause('termination_for_convenience', 'Art. 10', 'Elke partij kan het contract opzeggen met 3 maanden opzeg.', 'Either side may end it with three months\' notice.', '3 months')] });
offer('Brabo Energy - indexformule.pdf', 'Brabo Energy', '2026-11-20', {
  volumeTolerancePct: 15, priceComponents: [{ name: 'Energie (Belpex)', kind: 'indexed', unit: 'EUR/MWh', unitPrice: null, index: 'BELPEX', coefficient: 1.04, adder: 7, volumeShare: null, formula: '1.04 × Belpex + 7' }, fee('Vaste vergoeding', 10)],
  clauses: [clause('indexation', 'Art. 7', 'Prijs = 1,04 × maandgemiddelde Belpex + 7 EUR/MWh.', 'Price follows the monthly Belpex average.', '1.04 × Belpex + 7')] });

for (const mo of months('2026-01', '2026-10')) {
  const [y, m] = mo.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  let kwh = measuredKwh(9003, mo); let price = UNIT_PRICE[9003] / 1000;
  const lines = [];
  if (mo === '2026-08') kwh = Math.round(kwh * 1.12); // estimated reading, 12% too high
  if (mo === '2026-09') price = 0.1245; // not the contract price
  lines.push({ description: 'Energie normaal', category: 'energy', quantity: kwh, unit: 'kWh', unitPrice: price, amount: Math.round(kwh * price * 100) / 100, vatRate: 21 });
  lines.push({ description: 'Vaste vergoeding', category: 'fees', quantity: 1, unit: 'month', unitPrice: 15, amount: 15, vatRate: 21 });
  if (mo === '2026-10') lines.push({ description: 'Administratieve kost', category: 'fees', quantity: 1, unit: null, unitPrice: 9.5, amount: 9.5, vatRate: 21 });
  const total = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  add(dekade, `Voltara factuur ${mo}.pdf`, {
    docType: 'invoice', industry: 'electricity', title: `Voltara invoice ${mo}`, documentDate: `${mo}-28`, siteHints: [EAN.brewhouse],
    summary: `Monthly electricity invoice for the Antwerpen brewhouse, ${mo}.`,
    invoice: { number: `VOL-26-${String(m).padStart(4, '0')}`, supplier: 'Voltara Energie', utility: 'electricity', issuedAt: `${mo}-28`, dueAt: null,
      periodStart: `${mo}-01`, periodEnd: end, eanCodes: [EAN.brewhouse], meterReadings: [], lines,
      totalExclVat: total, vatAmount: Math.round(total * 21) / 100, totalInclVat: Math.round(total * 121) / 100, advancesDeducted: null, isSettlement: false },
  });
}

add(dekade, 'Zonnewerk - offerte PV 120 kWp.pdf', {
  docType: 'works_quote', industry: 'installation_works', title: 'Zonnewerk PV installation 120 kWp', documentDate: '2026-11-18', siteHints: [EAN.brewhouse, 'Kaaistraat 3, Antwerpen'],
  summary: 'Quote for a 120 kWp rooftop PV extension on the Antwerpen brewhouse, including inverters and grid connection.',
  works: { subcontractor: 'Zonnewerk Installaties BV', vatNumber: 'BE0999.111.222', quoteReference: 'ZW-2026-311', quotedAt: '2026-11-18', validUntil: '2027-01-31',
    scope: '120 kWp rooftop PV on the brewhouse: panels, two 50 kW inverters, cabling and AREI inspection.', siteAddress: 'Kaaistraat 3, 2000 Antwerpen', startDate: '2027-03-15', durationDays: 12,
    lines: [{ description: 'PV-panelen 300 × 400 Wp', quantity: 300, unit: 'pcs', unitPrice: 165, amount: 49500 }, { description: 'Omvormers 2 × 50 kW', quantity: 2, unit: 'pcs', unitPrice: 6800, amount: 13600 },
      { description: 'Montagestructuur en bekabeling', quantity: 1, unit: 'lot', unitPrice: 21400, amount: 21400 }, { description: 'Installatie, keuring AREI', quantity: 1, unit: 'lot', unitPrice: 12000, amount: 12000 }],
    totalExclVat: 96500, vatRate: 21, paymentTerms: '30% at order, 70% at commissioning', warrantyMonths: 120 },
});
add(dekade, 'Kraftwerk Systems - offerte WKK 200 kWe.pdf', {
  docType: 'equipment_quote', industry: 'chp', title: 'Kraftwerk Systems CHP unit 200 kWe', documentDate: '2026-11-26', siteHints: [EAN.brewhouse, 'Kaaistraat 3, Antwerpen'],
  summary: 'Quote for a 200 kWe gas-fired CHP (WKK) unit with heat recovery for the brewhouse, delivered and commissioned.',
  equipment: { supplier: 'Kraftwerk Systems NV', vatNumber: 'BE0999.333.444', quoteReference: 'KS-26-0412', quotedAt: '2026-11-26', validUntil: '2027-02-28', deliveryDate: '2027-05-15',
    includesInstallation: true,
    items: [
      { description: 'WKK-unit, gasmotor met warmterecuperatie', brand: 'Kraftwerk', model: 'KW-200G', quantity: 1, unit: 'pcs', unitPrice: 168000, amount: 168000, ratedKw: 200, capacityKwh: null },
      { description: 'Buffervat 10 m³', brand: null, model: null, quantity: 1, unit: 'pcs', unitPrice: 14500, amount: 14500, ratedKw: null, capacityKwh: null },
      { description: 'Plaatsing, aansluiting en indienststelling', brand: null, model: null, quantity: 1, unit: 'lot', unitPrice: 26000, amount: 26000, ratedKw: null, capacityKwh: null },
    ],
    totalExclVat: 208500, vatRate: 21, paymentTerms: '40% at order, 60% at commissioning', warrantyMonths: 24 },
});
add(dekade, 'Mail Voltara - wijziging vaste vergoeding.eml', {
  docType: 'correspondence', industry: 'electricity', confidence: 0.58, title: 'Voltara notice: fixed fee change', documentDate: '2026-11-24', siteHints: [EAN.brewhouse],
  summary: 'Voltara announces that the fixed fee rises from 15 to 19 €/month from January. Unclear whether this applies to the current contract.',
  warnings: ['The mail does not say which contract or delivery point it applies to.'],
});

// ── Roeselare warehouse: a contract that ends this month ──
add(dekade, 'Helios Stroom - contract magazijn Roeselare.pdf', {
  docType: 'contract', industry: 'electricity', title: 'Helios Stroom contract Roeselare warehouse 2026', documentDate: '2025-11-28', siteHints: [EAN.warehouse],
  summary: 'One-year fixed-price contract for the Roeselare warehouse, ending 31 December 2026 without tacit renewal.',
  contract: terms('Helios Stroom', EAN.warehouse, { signedAt: '2025-11-28', startDate: '2026-01-01', endDate: '2026-12-31', noticePeriodDays: 30, contractedVolumeMWh: 58, volumeTolerancePct: 20, priceComponents: [energy(UNIT_PRICE[9009]), fee('Vaste vergoeding', 12)] }),
});
for (const mo of ['2026-09', '2026-10']) {
  const kwh = measuredKwh(9009, mo); const amt = Math.round(kwh * UNIT_PRICE[9009] / 10) / 100;
  add(dekade, `Helios factuur Roeselare ${mo}.pdf`, {
    docType: 'invoice', industry: 'electricity', title: `Helios invoice Roeselare ${mo}`, documentDate: `${mo}-27`, siteHints: [EAN.warehouse], summary: `Monthly invoice Roeselare warehouse, ${mo}.`,
    invoice: { number: `HEL-R-${mo}`, supplier: 'Helios Stroom', utility: 'electricity', issuedAt: `${mo}-27`, dueAt: null, periodStart: `${mo}-01`, periodEnd: `${mo}-${mo === '2026-09' ? 30 : 31}`,
      eanCodes: [EAN.warehouse], meterReadings: [], lines: [{ description: 'Energie', category: 'energy', quantity: kwh, unit: 'kWh', unitPrice: UNIT_PRICE[9009] / 1000, amount: amt, vatRate: 21 }, { description: 'Vaste vergoeding', category: 'fees', quantity: 1, unit: 'month', unitPrice: 12, amount: 12, vatRate: 21 }],
      totalExclVat: Math.round((amt + 12) * 100) / 100, vatAmount: null, totalInclVat: null, advancesDeducted: null, isSettlement: false },
  });
}

// ── Genk e-truck depot (another customer) ──
add(kade7, 'Nordwind Power - contract Logistiek Kade 7.pdf', {
  docType: 'contract', industry: 'electricity', title: 'Nordwind Power contract Logistiek Kade 7', documentDate: '2025-06-10', siteHints: [EAN.depot],
  summary: 'Two-year fixed-price contract for the e-truck depot until June 2027, tacit renewal, three months notice.',
  contract: terms('Nordwind Power', EAN.depot, { signedAt: '2025-06-10', startDate: '2025-07-01', endDate: '2027-06-30', autoRenewal: true, renewalTermMonths: 24, noticePeriodDays: 90, contractedVolumeMWh: 620, volumeTolerancePct: 10, priceComponents: [energy(UNIT_PRICE[9010]), fee('Abonnement', 20)] }),
});

// ── through the real pipeline ──
let i = 0;
for (const d of docs) {
  const extraction = DocumentExtraction.parse(d.x);
  const out = await ingest(Buffer.from(`FleX Procure demo document ${i++}: ${d.fileName}\n\n${d.x.summary}\n`), {
    fileName: d.fileName, mime: 'text/plain', source: 'api', customerId: d.customer.id,
  }, { extractor: async () => ({ extraction, model: 'demo (canned extraction)' }) });
  console.log(`[seed] ${out.outcome.padEnd(9)} ${d.x.docType.padEnd(14)} ${d.fileName}`);
}

// ── budgets for 2026 (what finance planned: no growth, 115 €/MWh) ──
for (const [s, price] of [[brewhouse, 115], [warehouse, 124]]) {
  const emsId = s.emsSiteId;
  for (const mo of months('2026-01', '2026-12')) {
    await BudgetLine.create({ SiteId: s.id, utility: 'electricity', month: mo, volume: Math.round(measuredKwh(emsId, mo) / 1.04 / 10) / 100, price, source: 'manual' });
  }
}
console.log('[seed] done:', await Document.count(), 'documents');
await sequelize.close();
process.exit(0);
