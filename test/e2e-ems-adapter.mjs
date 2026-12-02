// Runs the EMS adapter AS procure_ro (grants from src/ems/schema.js) against
// test/fixtures/ems-fixture.sql. Proves the SQL, the grants and the tenant filter.
import assert from 'node:assert/strict';
import { Sequelize, QueryTypes } from 'sequelize';

process.env.EMS_TENANT_ID = '1';
const { checkEmsSchema, ems } = await import('../src/ems/client.js');
const { config } = await import('../src/config.js');

const link = await checkEmsSchema();
assert.equal(link.ok, true, link.reason);

const sites = await ems.sites();
assert.deepEqual(sites.map((s) => s.name), ['Gent bakery'], 'tenant 2 site must not appear');
assert.deepEqual(sites[0].eanCodes, ['541448800000000010']);
assert.equal(sites[0].customerName, 'Bakkerij Janssens');

const monthly = await ems.monthlyEnergy(10, '2026-09', '2026-10');
assert.deepEqual(monthly.map((m) => [m.month, m.volume]), [['2026-09', 30], ['2026-10', 31]]);
assert.equal(await ems.monthlyEnergy(20, '2026-01', '2026-12').then((r) => r.length), 0, "another organisation's site reads as empty");

const period = await ems.periodEnergy(10, '2026-10-01', '2026-10-31');
assert.equal(Math.round(period.electricityMWh), 31);

const market = await ems.market('electricity');
assert.equal(market.forwardCurve.length, 2);
assert.equal(Math.round(market.trend30dPct), 10);

const prof = await ems.profile(10);
assert.equal(prof.flexibleSharePct, 50);
assert.equal((await ems.energyContract(10))[0].supplier, 'Gamma Stroom');
assert.equal((await ems.findSubcontractor({ vatNumber: 'BE 0456 789 123' }))?.id, 1, 'matched by VAT, formatting ignored');
assert.equal((await ems.findSubcontractor({ name: 'Elektro Peeters' }))?.id, 1, 'matched by name without legal form');
assert.equal(await ems.findSubcontractor({ vatNumber: 'BE0999.999.999' }), null, "another organisation's firm is not matched");

assert.deepEqual(await ems.notify({ kind: 'procure.invoice_differs', severity: 'warning', title: 'Invoice differs', siteId: 10, dedupeKey: 'e2e-1', href: 'http://x/invoices/1' }), { ok: true });
assert.deepEqual(await ems.notify({ title: 'again', siteId: 10, dedupeKey: 'e2e-1' }), { duplicate: true });

// Least privilege: the adapter's own user cannot read Users, update or delete.
const ro = new Sequelize(config.ems.db.name, config.ems.db.user, config.ems.db.password, { host: config.ems.db.host, dialect: 'mariadb', logging: false });
for (const sql of ['SELECT * FROM Users', 'UPDATE Sites SET name = name', 'DELETE FROM Notifications', 'SELECT title FROM Notifications']) {
  await assert.rejects(ro.query(sql, { type: QueryTypes.SELECT }), /denied/i, `${sql} must be denied`);
}
console.log('ok: EMS adapter linked as procure_ro; tenant filter, aggregation, notify + dedupe, and denials all hold');
process.exit(0);
