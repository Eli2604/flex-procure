// Accept-offer → EMS, end to end: real FleX Procure database, fake EMS MCP
// (test/fakeEmsMcp.mjs, same tools and shapes as the EMS branch).
//   docker compose ... run --rm --no-deps -v "$PWD/test:/app/test" procure node test/e2e-activation.mjs
import assert from 'node:assert/strict';
import { startFakeEms } from './fakeEmsMcp.mjs';

const fake = await startFakeEms();
process.env.EMS_MCP_URL = fake.url;
process.env.EMS_MCP_TOKEN = fake.token;
process.env.EMS_MODE = 'mcp';
const { initDb, Customer, Site, Contract, Notification } = await import('../src/db/models.js');
const { acceptOffer, pushToEms } = await import('../src/services/activation.js');
const { checkEmsSchema } = await import('../src/ems/client.js');
await initDb({ owner: false });
assert.equal((await checkEmsSchema()).ok, true, 'EMS MCP link up');

const tag = Date.now().toString().slice(-6);
const cust = await Customer.create({ name: `Bakkerij ${tag}`, folder: `Bakkerij ${tag}`, vatNumber: 'BE0123456789' });
const site = await Site.create({ name: `Brugge ${tag}`, address: 'Markt 1, Brugge', eanCodes: [`54144880${tag.padStart(10, '0')}`], CustomerId: cust.id });
const terms = (supplier, price, startDate, endDate) => ({ supplier, startDate, endDate, priceComponents: [
  { name: 'Energie', kind: 'fixed', unit: 'EUR/MWh', unitPrice: price }, { name: 'Vaste vergoeding', unit: 'EUR/month', unitPrice: 12.5 }] });
const offer = (supplier, price, s, e) => Contract.create({ kind: 'offer', status: 'offered', utility: 'electricity', supplierName: supplier, SiteId: site.id, startDate: s, endDate: e, terms: terms(supplier, price, s, e) });

// 1. Accept: site is new in the EMS → created first, then the contract.
// Open-ended on purpose: the renewal below has to END it.
const o1 = await offer('Engie', 96.4, '2027-01-01', undefined);
const r1 = await acceptOffer(o1.id, { by: 'procurement@test' });
assert.equal(r1.ok, true); assert.equal(r1.push.ok, true, r1.push.error);
const seq = fake.calls.map((c) => c.name);
assert.deepEqual(seq, ['list_sites', 'create_site', 'add_site_energy_contract', 'raise_notification'].filter((n) => seq.includes(n)), 'order: site, contract, then the EMS bell');
const cs = fake.calls.find((c) => c.name === 'create_site').args;
const ac = fake.calls.find((c) => c.name === 'add_site_energy_contract').args;
assert.equal(cs.customerName, cust.name); assert.equal(cs.ean, site.eanCodes[0]);
assert.deepEqual([ac.priceType, ac.fixedPriceEurMwh, ac.fixedMonthlyEur, ac.utility, ac.startDate], ['fixed', 96.4, 12.5, 'electricity_ac', '2027-01-01']);
await site.reload(); await o1.reload();
assert.equal(o1.status, 'accepted');
const k1 = await Contract.findByPk(r1.contractId);
assert.equal(k1.kind, 'contract'); assert.equal(k1.acceptedFrom, o1.id);
assert.equal(site.emsSiteId, cs && fake.state.sites.at(-1).id);
assert.ok(k1.emsContractId, 'EMS contract id stored'); assert.equal(k1.emsSyncError, null);

// 2. Accepting again / pushing again duplicates nothing.
assert.equal((await acceptOffer(o1.id)).contractId, k1.id);
const again = await pushToEms(k1.id);
assert.equal(again.ok, true); assert.match(again.notes.join(' '), /already had this contract/);

// 3. Renewal: the next year's offer accepted → previous ends locally and in the EMS.
const o2 = await offer('Luminus', 91, '2028-01-01', '2028-12-31');
const r2 = await acceptOffer(o2.id);
assert.equal(r2.push.ok, true);
assert.match(r2.push.notes.join(' '), /Engie\) now ends 2027-12-31/);
await k1.reload(); assert.equal(k1.status, 'ended');
assert.equal(fake.calls.filter((c) => c.name === 'create_site').length, 1, 'site created once, then reused');

// 4. A contract the EMS cannot price is refused with the reason stored, nothing sent.
const before = fake.calls.length;
const tel = await Contract.create({ kind: 'contract', status: 'active', utility: 'telecom', supplierName: 'Proximus', SiteId: site.id, startDate: '2027-01-01', terms: terms('Proximus', 1, '2027-01-01') });
const rt = await pushToEms(tel.id);
assert.equal(rt.ok, false); await tel.reload();
assert.match(tel.emsSyncError, /electricity, gas, water and heat/);
assert.equal(fake.calls.length, before, 'nothing sent to the EMS');

// 5. A second local site for the SAME connection (same EAN): the EMS answers with the
//    site already linked here — reported for a merge, not a crash, nothing recorded.
const dupSite = await Site.create({ name: `Brugge duplicate ${tag}`, eanCodes: site.eanCodes, CustomerId: cust.id });
const dupOffer = await Contract.create({ kind: 'offer', status: 'offered', utility: 'electricity', supplierName: 'Eneco', SiteId: dupSite.id, startDate: '2029-01-01', terms: terms('Eneco', 88, '2029-01-01') });
const rd = await acceptOffer(dupOffer.id);
assert.equal(rd.push.ok, false);
assert.match(rd.push.error, /already knows this connection.*Merge/);

// 6. The bell got told, once per push.
assert.ok(await Notification.count({ where: { kind: 'contract' } }) >= 2);
console.log(`ok: offer accepted → site created in EMS (#${site.emsSiteId}) → contract #${k1.emsContractId}; re-push idempotent; renewal closed Engie on 2027-12-31; telecom refused with reason`);
fake.close();
process.exit(0);
