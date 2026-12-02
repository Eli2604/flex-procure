import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldEscalate, extractDocument } from '../src/llm/extract.js';
import { ExtractionError } from '../src/llm/common.js';
import { periodEnergy, monthlyRows, marketSnapshot, siteProfile } from '../src/ems/aggregate.js';
import { grantSql, EMS_TABLES } from '../src/ems/schema.js';

const policy = { escalateConfidence: 0.75, escalateTypes: ['contract', 'offer', 'invoice'] };
const x = (docType, confidence) => ({ docType, confidence, warnings: [] });

test('escalation policy: errors, low confidence and money documents go to Claude', () => {
  assert.equal(shouldEscalate({ error: new ExtractionError('scan', 'needs_vision') }, policy).escalate, true);
  assert.equal(shouldEscalate({ extraction: x('receipt', 0.6) }, policy).escalate, true);
  assert.equal(shouldEscalate({ extraction: x('contract', 0.95) }, policy).escalate, true);
  assert.equal(shouldEscalate({ extraction: x('receipt', 0.9) }, policy).escalate, false);
  assert.equal(shouldEscalate({ extraction: x('asset_nameplate', 0.8) }, policy).escalate, false);
});

const ok = (model, docType, confidence) => async () => ({ extraction: x(docType, confidence), model });
const fail = (code) => async () => { throw new ExtractionError(code, code); };

test('router auto: local answer kept when good enough', async () => {
  const r = await extractDocument(Buffer.from(''), 'text/plain', {}, { provider: 'auto', claudeAvailable: true, ollama: ok('ollama:l', 'receipt', 0.9), claude: fail('should-not-run') });
  assert.equal(r.model, 'ollama:l');
  assert.equal(r.attempts.length, 1);
});

test('router auto: contract escalates to Claude and records why', async () => {
  const r = await extractDocument(Buffer.from(''), 'application/pdf', {}, { provider: 'auto', claudeAvailable: true, ollama: ok('ollama:l', 'contract', 0.9), claude: ok('claude:o', 'contract', 0.97) });
  assert.equal(r.model, 'claude:o');
  assert.match(r.attempts[1].escalatedBecause, /contract/);
});

test('router auto: scanned PDF skips local and is read by Claude', async () => {
  const r = await extractDocument(Buffer.from(''), 'application/pdf', {}, { provider: 'auto', claudeAvailable: true, ollama: fail('needs_vision'), claude: ok('claude:o', 'invoice', 0.9) });
  assert.equal(r.model, 'claude:o');
  assert.equal(r.attempts[0].ok, false);
});

test('router auto without a Claude key keeps the local result', async () => {
  const r = await extractDocument(Buffer.from(''), 'application/pdf', {}, { provider: 'auto', claudeAvailable: false, ollama: ok('ollama:l', 'contract', 0.5), claude: fail('x') });
  assert.equal(r.model, 'ollama:l');
});

test('router auto: Claude failure falls back to the local reading with a warning', async () => {
  const r = await extractDocument(Buffer.from(''), 'application/pdf', {}, { provider: 'auto', claudeAvailable: true, ollama: ok('ollama:l', 'offer', 0.9), claude: fail('rate_limited') });
  assert.equal(r.model, 'ollama:l');
  assert.match(r.extraction.warnings[0], /Claude confirmation failed/);
});

test('router ollama-only never calls Claude; failure propagates with attempts', async () => {
  await assert.rejects(
    extractDocument(Buffer.from(''), 'image/png', {}, { provider: 'ollama', claudeAvailable: true, ollama: fail('needs_vision'), claude: ok('claude:o', 'receipt', 1) }),
    (e) => e.attempts?.length === 1,
  );
});

test('EMS aggregation: period pro-rating, monthly units, market snapshot, profile', () => {
  const rows = [{ periodStart: '2026-10-01', importKwh: 31000, injectionKwh: 3100 }];
  const p = periodEnergy(rows, '2026-10-01', '2026-10-15');
  assert.equal(Math.round(p.electricityMWh), 15);
  assert.equal(p.coverage, 1);
  assert.ok(periodEnergy(rows, '2026-10-15', '2026-11-14').coverage < 0.6, 'half the period unmeasured');
  assert.deepEqual(monthlyRows([{ periodStart: '2026-10-01', importKwh: 31000, unitCostEurKwh: 0.1, costEur: 3100 }]).map((r) => [r.month, r.volume, r.unitCostEur]), [['2026-10', 31, 100]]);
  const spot = Array.from({ length: 10 }, (_, i) => ({ price: 80 + (i % 2) * 20, datetime: new Date(Date.UTC(2026, 9, i + 1, 12)) }));
  const fwd = [{ productName: 'CAL-27-BL', tradeDate: '2026-10-01', settlement: 90 }, { productName: 'CAL-27-BL', tradeDate: '2026-10-30', settlement: 99 }, { productName: 'CAL-27-PK', tradeDate: '2026-10-30', settlement: 120 }];
  const m = marketSnapshot(spot, fwd);
  assert.equal(m.indices.EPEX_DA, 90);
  assert.equal(m.forwardCurve.length, 1, 'peak products excluded');
  assert.equal(Math.round(m.trend30dPct), 10);
  assert.ok(m.volatility > 0);
  const prof = siteProfile([{ importKwh: 10000 }, { importKwh: 14000 }], [{ id: 1, type: 'Grid' }, { id: 2, type: 'Battery' }, { id: 3, type: 'PV' }]);
  assert.equal(prof.annualMWh, 144);
  assert.equal(prof.flexibleSharePct, 50);
});

test('EMS grants: SELECT on each contract table, INSERT only on Notifications', () => {
  const sql = grantSql('contracts_ro');
  for (const t of Object.keys(EMS_TABLES)) assert.match(sql, new RegExp(`GRANT SELECT ON \`\\$\\{DB\\}\`\\.\`${t}\``));
  assert.equal((sql.match(/INSERT/g) || []).length, 1);
  assert.match(sql, /INSERT ON `\$\{DB\}`\.`Notifications`/);
  assert.doesNotMatch(sql, /UPDATE|DELETE|ALL PRIVILEGES/);
});
