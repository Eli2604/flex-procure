import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeEms } from './fakeEmsMcp.mjs';
import { offerToEmsContract, siteForEms } from '../src/ems/contractMapping.js';

// The client reads its URL/token from config at call time; set them before import.
const fake = await startFakeEms();
process.env.EMS_MCP_URL = fake.url;
process.env.EMS_MCP_TOKEN = fake.token;
const { mcpEms, checkLink, callTool } = await import('../src/ems/mcpClient.js');
after(() => fake.close());

const fixed = (price, extra = {}) => ({ name: 'Energie', kind: 'fixed', unit: 'EUR/MWh', unitPrice: price, ...extra });

test('mapping: fixed price, monthly fee, take-or-pay', () => {
  const r = offerToEmsContract({ startDate: '2027-01-01', endDate: '2027-12-31', supplier: 'Engie', takeOrPay: true,
    priceComponents: [fixed(96.4), { name: 'Vaste vergoeding', unit: 'EUR/month', unitPrice: 15 }] }, { utility: 'electricity' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.args, { supplier: 'Engie', utility: 'electricity_ac', direction: 'consumption', startDate: '2027-01-01', endDate: '2027-12-31', signedDate: undefined,
    priceType: 'fixed', fixedPriceEurMwh: 96.4, fixedMonthlyEur: 15, settlementMode: 'take_or_pay' });
});

test('mapping: day-ahead indexed → dynamic; monthly Belpex → variable; adder in kWh converted', () => {
  const dyn = offerToEmsContract({ startDate: '2027-01-01', supplier: 'X', priceComponents: [{ name: 'Energy', kind: 'indexed', unit: 'EUR/kWh', index: 'EPEX_DA', coefficient: 1, adder: 0.012 }] }, { utility: 'electricity' });
  assert.equal(dyn.args.priceType, 'dynamic');
  assert.equal(dyn.args.indexAdderEurMwh, 12);
  const mon = offerToEmsContract({ startDate: '2027-01-01', supplier: 'X', priceComponents: [{ name: 'Energy', kind: 'indexed', unit: 'EUR/MWh', index: 'BELPEX_M', coefficient: 1.05, adder: 8 }] }, { utility: 'electricity' });
  assert.equal(mon.args.priceType, 'variable');
  assert.equal(mon.args.variableIndex, 'belpex_monthly');
  assert.equal(mon.args.indexMultiplier, 1.05);
});

test('mapping: peak/off-peak → tou; refusals say why', () => {
  const tou = offerToEmsContract({ startDate: '2027-01-01', supplier: 'X', priceComponents: [fixed(110, { name: 'Energie piek' }), fixed(80, { name: 'Energie dal' })] }, { utility: 'electricity' });
  assert.deepEqual([tou.args.priceType, tou.args.touPeakEurMwh, tou.args.touOffpeakEurMwh], ['tou', 110, 80]);
  assert.match(offerToEmsContract({ startDate: '2027-01-01', supplier: 'X', priceComponents: [fixed(1)] }, { utility: 'telecom' }).reason, /electricity, gas, water and heat/);
  assert.match(offerToEmsContract({ supplier: 'X', priceComponents: [fixed(1)] }, { utility: 'gas' }).reason, /start date/);
  const split = offerToEmsContract({ startDate: '2027-01-01', supplier: 'X', priceComponents: [fixed(90, { volumeShare: 0.6 }), { name: 'Idx', kind: 'indexed', unit: 'EUR/MWh', index: 'EPEX_DA', coefficient: 1, adder: 5, volumeShare: 0.4 }] }, { utility: 'electricity' });
  assert.equal(split.args.priceType, 'fixed');
  assert.match(split.notes[0], /no split type/);
  assert.equal(siteForEms({ name: 'Gent', eanCodes: ['5414…'] }, { name: 'Bakkerij' }).customerName, 'Bakkerij');
});

test('MCP link: tools present, wrong token refused, missing tools reported', async () => {
  assert.equal((await checkLink()).ok, true);
  await assert.rejects(callTool('list_sites', {}, { link: { url: fake.url, token: 'ems_v1_wrong' } }));
  assert.equal((await checkLink({ url: fake.url, token: 'ems_v1_wrong' })).ok, false);
  const partial = await startFakeEms({ omit: ['create_site', 'add_site_energy_contract'] });
  const r = await checkLink({ url: partial.url, token: partial.token });
  partial.close();
  assert.equal(r.ok, false);
  assert.match(r.reason, /create_site, add_site_energy_contract/);
});

test('MCP reads map onto the same shapes as the database link', async () => {
  const sites = await mcpEms.sites();
  assert.deepEqual(sites.map((s) => [s.id, s.customerName, s.eanCodes]), [[2, 'Bakkerij Janssens', ['541448800000000010']]]);
  assert.deepEqual((await mcpEms.monthlyEnergy(2, '2026-10', '2026-10')).map((m) => [m.month, m.volume, m.unitCostEur]), [['2026-10', 31, 100]]);
  assert.equal(Math.round((await mcpEms.periodEnergy(2, '2026-10-01', '2026-10-15')).electricityMWh), 15);
  const mk = await mcpEms.market('electricity');
  assert.equal(mk.indices.EPEX_DA, 90);
  assert.equal(mk.forwardCurve[0].price, 99);
  assert.equal((await mcpEms.findSubcontractor({ vatNumber: 'BE 0456 789 123' }))?.id, 1);
  assert.equal(await mcpEms.monthlyEnergy(999, '2026-01', '2026-12'), null, 'an unknown/foreign site reads as no data');
});

test('MCP writes: create site (idempotent on EAN), add contract, renewal closes the previous one', async () => {
  const s1 = await mcpEms.createSite({ name: 'Brugge shop', customerName: 'Bakkerij Janssens', ean: '541448800000000099' });
  assert.equal(s1.created, true);
  assert.equal((await mcpEms.createSite({ name: 'dup', ean: '541448800000000099' })).siteId, s1.siteId);
  const c1 = await mcpEms.addEnergyContract({ siteId: s1.siteId, supplier: 'Engie', priceType: 'fixed', fixedPriceEurMwh: 96, startDate: '2027-01-01' });
  const c2 = await mcpEms.addEnergyContract({ siteId: s1.siteId, supplier: 'Luminus', priceType: 'fixed', fixedPriceEurMwh: 91, startDate: '2028-01-01' });
  assert.equal(c2.closedPrevious.endDate, '2027-12-31');
  assert.equal((await mcpEms.addEnergyContract({ siteId: s1.siteId, supplier: 'Luminus', priceType: 'fixed', fixedPriceEurMwh: 91, startDate: '2028-01-01' })).created, false);
  assert.equal((await mcpEms.addEnergyContract({ siteId: 4242, supplier: 'X', priceType: 'fixed', startDate: '2027-01-01' })).ok, false);
  assert.ok(c1.ok && c2.ok);
});
