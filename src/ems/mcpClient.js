// EMS link over the EMS's own MCP server (preferred): the EMS token's role and
// organisation decide what this service may read and write — the same checks
// every other EMS client goes through. One token per EMS organisation.
//
// Every read degrades to null on failure (results then show as "unverified");
// writes return { ok:false, error } so the caller can show why.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from '../config.js';
import { periodEnergy, monthlyRows, marketSnapshot, siteProfile, forwardSeries } from './aggregate.js';

/** The tools this service relies on; checked at boot and on each site sync. */
export const REQUIRED_TOOLS = ['list_sites', 'get_site', 'get_site_period_costs', 'query_spot_prices', 'query_forward_prices',
  'list_subcontractors', 'raise_notification', 'create_site', 'add_site_energy_contract'];

async function connect({ url = config.ems.mcp.url, token = config.ems.mcp.token } = {}) {
  const client = new Client({ name: 'flex-procure', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

/** Call one EMS tool; returns parsed JSON, or throws with the tool's own message. */
export async function callTool(name, args = {}, { client: given, link } = {}) {
  const client = given || await connect(link);
  try {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (r.isError) throw new Error(text || `${name} failed`);
    return text ? JSON.parse(text) : null;
  } finally {
    if (!given) await client.close().catch(() => {});
  }
}

const soft = async (name, args) => {
  try { return await callTool(name, args); } catch (e) { console.warn(`[ems:mcp] ${name}: ${e.message}`); return null; }
};

export async function checkLink(link) {
  if (!(link?.token || config.ems.mcp.token)) return { ok: false, reason: 'EMS_MCP_TOKEN not set' };
  let client;
  try {
    client = await connect(link);
    const { tools } = await client.listTools();
    const have = new Set(tools.map((t) => t.name));
    const missing = REQUIRED_TOOLS.filter((t) => !have.has(t));
    return missing.length
      ? { ok: false, reason: `EMS MCP lacks tools: ${missing.join(', ')} (EMS release without the procurement link)`, via: 'mcp' }
      : { ok: true, reason: `EMS MCP linked (${tools.length} tools)`, via: 'mcp', checkedAt: new Date().toISOString() };
  } catch (e) {
    return { ok: false, reason: `EMS MCP unreachable or token refused: ${e.message}`, via: 'mcp' };
  } finally { await client?.close().catch(() => {}); }
}

const toRow = (r) => ({ periodStart: r.period, importKwh: r.importKwh, injectionKwh: r.injectionKwh, costEur: r.costEur,
  unitCostEurKwh: r.unitCostEurMwh == null ? null : r.unitCostEurMwh / 1000, contractSource: r.contractSource });

export const mcpEms = {
  async sites() {
    const list = await soft('list_sites', {});
    if (!list) return null;
    const out = [];
    for (const s of list) {
      const d = await soft('get_site', { id: s.id });
      out.push({
        id: s.id, name: s.name, address: d?.address ?? null, lat: d?.lat ?? null, lng: d?.lng ?? null,
        customerId: null, customerName: s.customer || null,
        eanCodes: (d?.assets || []).filter((a) => a.type === 'Grid' && a.ean).map((a) => String(a.ean)),
        energyContracts: d?.energyContracts || [],
      });
    }
    return out;
  },
  async monthlyEnergy(siteId, from, to) {
    const rows = await soft('get_site_period_costs', { siteId, from, to });
    return rows && monthlyRows(rows.map(toRow));
  },
  async periodEnergy(siteId, from, to) {
    const rows = await soft('get_site_period_costs', { siteId, from: String(from).slice(0, 7), to: String(to).slice(0, 7) });
    return rows && periodEnergy(rows.map(toRow), from, to);
  },
  async market(utility = 'electricity', from, to) {
    // The spot tool returns at most 2000 rows: 20 days of quarter-hours.
    const end = to ? new Date(`${to}T23:59:59Z`) : new Date();
    const start = from ? new Date(`${from}T00:00:00Z`) : new Date(+end - 20 * 864e5);
    const spot = await soft('query_spot_prices', { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) });
    if (!spot) return null;
    const fwd = await soft('query_forward_prices', { days: 45 }) || [];
    const forwards = fwd.flatMap((p) => [
      { productName: p.product, tradeDate: p.first.tradeDate, settlement: p.first.priceEurMwh },
      { productName: p.product, tradeDate: p.latest.tradeDate, settlement: p.latest.priceEurMwh },
    ]);
    return { utility, ...marketSnapshot(spot.map((s) => ({ price: s.price_eur_mwh, datetime: s.datetime })), forwards), from: start.toISOString(), to: end.toISOString() };
  },
  async forwardSeries() {
    const fwd = await soft('query_forward_prices', { days: 214 });
    if (!fwd?.length) return null;
    return forwardSeries(fwd.flatMap((p) => [
      { productName: p.product, tradeDate: p.first.tradeDate, settlement: p.first.priceEurMwh },
      { productName: p.product, tradeDate: p.latest.tradeDate, settlement: p.latest.priceEurMwh },
    ]));
  },
  async profile(siteId) {
    const since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 7);
    const rows = await soft('get_site_period_costs', { siteId, from: since });
    if (!rows) return null;
    const d = await soft('get_site', { id: siteId });
    return { siteId, ...siteProfile(rows, (d?.assets || []).map((a) => ({ ...a, controllable: false }))) };
  },
  energyContract: async (siteId) => (await soft('get_site', { id: siteId }))?.energyContracts ?? null,
  degreeDays: async () => [],
  subcontractors: () => soft('list_subcontractors', {}),
  async findSubcontractor({ vatNumber, name }) {
    const rows = await soft('list_subcontractors', {});
    if (!rows) return null;
    const vat = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^BE0?/, 'BE');
    const n = (s) => String(s || '').toLowerCase().replace(/\b(bv|nv|bvba|srl|sa|sprl|vof|commv)\b/g, '').replace(/[^a-z0-9]/g, '');
    return (vatNumber && rows.find((r) => r.vatNumber && vat(r.vatNumber) === vat(vatNumber)))
      || (name && rows.find((r) => n(r.name) && n(r.name) === n(name))) || null;
  },
  async notify({ kind, severity, title, body, href, siteId, dedupeKey }) {
    return soft('raise_notification', {
      title: String(title).slice(0, 200), body: body ? String(body).slice(0, 2000) : undefined,
      severity: ['info', 'warning', 'critical'].includes(severity) ? severity : 'info',
      siteId: siteId ?? undefined, href: href || undefined, dedupeKey: dedupeKey ? String(dedupeKey).slice(0, 150) : undefined,
      kind: String(kind || 'procurement').slice(0, 40),
    });
  },
  // ── writes ──
  async createSite(fields) {
    try { return { ok: true, ...(await callTool('create_site', fields)) }; } catch (e) { return { ok: false, error: e.message }; }
  },
  async addEnergyContract(args) {
    try { return { ok: true, ...(await callTool('add_site_energy_contract', args)) }; } catch (e) { return { ok: false, error: e.message }; }
  },
};
