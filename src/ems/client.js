// Link to the EMS (github.com/Eli2604/EMS-project) WITHOUT changing EMS code:
// a least-privilege user on the EMS MariaDB (granted by scripts/qnap-install.sh
// from src/ems/schema.js). Read-only except INSERT into Notifications.
//
// Every call degrades to null on failure: this service keeps working (results
// marked "unverified") when EMS is down or its schema moved.

import { Sequelize, QueryTypes } from 'sequelize';
import { config } from '../config.js';
import { EMS_TABLES, EMS_WRITE_TABLES } from './schema.js';
import { periodEnergy, monthlyRows, marketSnapshot, forwardSeries, siteProfile } from './aggregate.js';

let db = null;
let state = { ok: false, reason: 'not checked' };
export const emsStatus = () => state;

function conn() {
  if (config.ems.mode !== 'db' || !config.ems.db.password) return null;
  return (db ??= new Sequelize(config.ems.db.name, config.ems.db.user, config.ems.db.password, {
    host: config.ems.db.host, port: config.ems.db.port, dialect: 'mariadb', logging: false,
    pool: { max: 3 }, dialectOptions: { connectTimeout: 8000 },
  }));
}

/** Verify every table/column in schema.js exists; switch the adapter off if not. */
async function checkDbSchema() {
  const c = conn();
  if (!c) { state = { ok: false, reason: config.ems.mode === 'off' ? 'EMS_MODE=off' : 'EMS_DB_PASSWORD not set' }; return state; }
  try {
    const want = { ...EMS_TABLES, ...EMS_WRITE_TABLES };
    const rows = await c.query(
      `SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${Object.keys(want).map(() => '?').join(',')})`,
      { replacements: [config.ems.db.name, ...Object.keys(want)], type: QueryTypes.SELECT },
    );
    const have = new Set(rows.map((r) => `${r.t}.${r.c}`));
    const missing = Object.entries(want).flatMap(([t, cols]) => cols.filter((col) => !have.has(`${t}.${col}`)).map((col) => `${t}.${col}`));
    state = missing.length
      ? { ok: false, reason: `EMS schema differs from the verified contract: missing ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}` }
      : { ok: true, reason: 'schema matches', checkedAt: new Date().toISOString() };
  } catch (e) {
    state = { ok: false, reason: `EMS database unreachable: ${e.message}` };
  }
  if (!state.ok) console.warn(`[ems] adapter off — ${state.reason}`);
  return state;
}

async function q(sql, replacements = {}) {
  const c = conn();
  if (!c || !state.ok) return null;
  try { return await c.query(sql, { replacements, type: QueryTypes.SELECT }); } catch (e) {
    console.warn(`[ems] query failed: ${e.message}`);
    return null;
  }
}
const tenant = (alias = '') => (config.ems.tenantId != null ? ` AND ${alias}tenantId = :tenantId` : '');
const T = () => ({ tenantId: config.ems.tenantId });

const dbEms = {
  async sites() {
    const rows = await q(`SELECT s.id, s.name, s.address, s.lat, s.lng, s.customerId, COALESCE(c.name, s.customer) customerName
      FROM Sites s LEFT JOIN Customers c ON c.id = s.customerId WHERE 1=1${tenant('s.')}`, T());
    if (!rows) return null;
    const eans = await q(`SELECT siteId, ean FROM Assets WHERE type = 'Grid' AND ean IS NOT NULL${tenant()}`, T()) || [];
    return rows.map((s) => ({ ...s, eanCodes: eans.filter((e) => e.siteId === s.id).map((e) => String(e.ean)) }));
  },

  async monthlyEnergy(siteId, from, to) {
    const rows = await q(`SELECT periodStart, importKwh, injectionKwh, costEur, unitCostEurKwh, contractSource FROM site_period_costs
      WHERE siteId = :siteId AND periodKind = 'month' AND periodStart BETWEEN :a AND :b${tenant()} ORDER BY periodStart`,
    { siteId, a: `${from}-01`, b: `${to}-31`, ...T() });
    return rows && monthlyRows(rows);
  },

  async periodEnergy(siteId, from, to) {
    const rows = await q(`SELECT periodStart, importKwh, injectionKwh FROM site_period_costs
      WHERE siteId = :siteId AND periodKind = 'month' AND periodStart BETWEEN :a AND :b${tenant()}`,
    { siteId, a: `${String(from).slice(0, 7)}-01`, b: to, ...T() });
    return rows && periodEnergy(rows, from, to);
  },

  async market(utility = 'electricity', from, to) {
    const end = to ? new Date(`${to}T23:59:59Z`) : new Date();
    const start = from ? new Date(`${from}T00:00:00Z`) : new Date(+end - 30 * 864e5);
    const spot = await q('SELECT price, datetime FROM SpotPrices WHERE biddingZone = :z AND datetime BETWEEN :a AND :b ORDER BY datetime, id',
      { z: config.ems.biddingZone, a: start, b: end });
    if (!spot) return null;
    const fwd = await q("SELECT productName, tradeDate, settlement, last FROM TradingProductPrices WHERE productName LIKE 'CAL-%' AND tradeDate >= :since",
      { since: new Date(Date.now() - 45 * 864e5) }) || [];
    return { utility, ...marketSnapshot(spot, fwd), from: start.toISOString(), to: end.toISOString() };
  },

  /** Front Cal baseload forward over the last 7 months (Price evolution's market line). */
  async forwardSeries() {
    const rows = await q("SELECT productName, tradeDate, settlement, last FROM TradingProductPrices WHERE productName LIKE '%CAL-%' AND tradeDate >= :since ORDER BY tradeDate",
      { since: new Date(Date.now() - 214 * 864e5) });
    return rows && forwardSeries(rows);
  },

  async profile(siteId) {
    const since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
    const costs = await q(`SELECT importKwh FROM site_period_costs WHERE siteId = :siteId AND periodKind = 'month' AND periodStart >= :since${tenant()}`, { siteId, since, ...T() });
    if (!costs) return null;
    const assets = await q(`SELECT id, type, name, controllable FROM Assets WHERE siteId = :siteId${tenant()}`, { siteId, ...T() }) || [];
    return { siteId, ...siteProfile(costs, assets) };
  },

  energyContract: (siteId) => q(`SELECT id, supplier, startDate, endDate, priceType, variableIndex, utilityType FROM SiteEnergyContracts WHERE siteId = :siteId${tenant()} ORDER BY startDate DESC`, { siteId, ...T() }),

  /** EMS subcontractor register (firms we buy works from). */
  subcontractors: () => q(`SELECT id, name, vatNumber, email, trades, active FROM Subcontractors WHERE 1=1${tenant()} ORDER BY name`, T()),

  /** Match a quote's firm to the register: VAT number first, then exact name. */
  async findSubcontractor({ vatNumber, name }) {
    const rows = await ems.subcontractors();
    if (!rows) return null;
    const vat = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^BE0?/, 'BE');
    const n = (s) => String(s || '').toLowerCase().replace(/\b(bv|nv|bvba|srl|sa|sprl|vof|commv)\b/g, '').replace(/[^a-z0-9]/g, '');
    return (vatNumber && rows.find((r) => r.vatNumber && vat(r.vatNumber) === vat(vatNumber)))
      || (name && rows.find((r) => n(r.name) && n(r.name) === n(name))) || null;
  },

  /** Degree days are computed here from site coordinates (see 6h plan); EMS stores none. */
  degreeDays: async () => [],

  /** File a notification in the EMS bell of the site's organisation. */
  async notify({ kind, severity, title, body, href, siteId, dedupeKey }) {
    const c = conn();
    if (!c || !state.ok || siteId == null) return null; // EMS notifications are organisation-scoped: need a site to know whose
    try {
      const [site] = await c.query('SELECT id, tenantId FROM Sites WHERE id = :siteId', { replacements: { siteId }, type: QueryTypes.SELECT });
      if (!site) return null;
      const key = dedupeKey ? `procure:${String(dedupeKey).slice(0, 150)}` : null;
      if (key) {
        const [dup] = await c.query('SELECT id FROM Notifications WHERE dedupeKey = :key LIMIT 1', { replacements: { key }, type: QueryTypes.SELECT });
        if (dup) return { duplicate: true };
      }
      await c.query(`INSERT INTO Notifications (kind, severity, title, body, scope, dedupeKey, audience, siteId, href, tenantId, createdAt, updatedAt)
        VALUES (:kind, :severity, :title, :body, 'site', :key, 'tenant', :siteId, :href, :tenantId, NOW(), NOW())`, {
        replacements: {
          kind: String(kind || 'procure').slice(0, 40), severity: ['info', 'warning', 'critical'].includes(severity) ? severity : 'info',
          title: String(title).slice(0, 200), body: String(body || '').slice(0, 2000), key, siteId: site.id,
          href: typeof href === 'string' && /^https?:\/\//.test(href) ? href : null, tenantId: site.tenantId,
        },
      });
      return { ok: true };
    } catch (e) {
      console.warn(`[ems] notify failed: ${e.message}`);
      return null;
    }
  },
};

// ── Adapter selection ────────────────────────────────────────────────────────
// mcp: the EMS's own MCP server with an organisation token (preferred).
// db:  read-only database user (legacy; no writes).
import { mcpEms, checkLink as checkMcpLink } from './mcpClient.js';

const noWrites = async () => ({ ok: false, error: 'Writing to the EMS needs the MCP link (EMS_MCP_TOKEN); the database link is read-only.' });
const active = () => (config.ems.mode === 'mcp' ? mcpEms : { ...dbEms, createSite: noWrites, addEnergyContract: noWrites });

/** The EMS link in use — same interface whichever transport is behind it. */
export const ems = new Proxy({}, { get: (_t, k) => active()[k] });

/** Verify the link (tools present / schema matches); switches reads off when it fails. */
export async function checkEmsSchema() {
  if (config.ems.mode === 'off') { state = { ok: false, reason: 'EMS_MODE=off' }; return state; }
  state = config.ems.mode === 'mcp' ? await checkMcpLink() : await checkDbSchema();
  if (!state.ok) console.warn(`[ems] link off — ${state.reason}`);
  return state;
}
