// A stand-in EMS MCP server for tests: same tool names, argument schemas and
// response shapes as the EMS's procurement-link tools (EMS-project
// server/src/mcp-server.mjs, branch feat/mcp-procure-tools). Records every call.
import express from 'express';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

// Options for a demo (tools/demo): own sites, measured months, forward prices, subcontractors,
// and a fixed host/port. Tests use the defaults.
export async function startFakeEms({ token = 'ems_v1_test', omit = [], sites, periodCosts, forwards, subcontractors, host = '127.0.0.1', port = 0 } = {}) {
  const calls = [];
  const state = {
    sites: sites || [{ id: 2, name: 'Gent bakery', customer: 'Bakkerij Janssens', address: 'Kouter 1, Gent', assets: [{ id: 3, type: 'Grid', ean: '541448800000000010' }], energyContracts: [] }],
    // Random bases: a persistent test database must not see the same EMS ids twice.
    nextSiteId: 1000 + Math.floor(Math.random() * 1e6), nextContractId: 1e7 + Math.floor(Math.random() * 1e6),
  };
  const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  const err = (m) => ({ content: [{ type: 'text', text: `Error: ${m}` }], isError: true });
  const tools = {
    list_sites: [{}, () => ok(state.sites.map((s) => ({ id: s.id, name: s.name, customer: s.customer })))],
    get_site: [{ id: z.number() }, ({ id }) => { const s = state.sites.find((x) => x.id === id); return s ? ok(s) : err(`Site ${id} not found`); }],
    get_site_period_costs: [{ siteId: z.number(), from: z.string().optional(), to: z.string().optional() }, ({ siteId, from, to }) => (periodCosts
      ? ok((periodCosts[siteId] || []).filter((r) => (!from || r.period.slice(0, 7) >= from.slice(0, 7)) && (!to || r.period.slice(0, 7) <= to.slice(0, 7))))
      : siteId === 2
      ? ok([{ period: '2026-10-01', scope: 'site', importKwh: 31000, injectionKwh: 1000, costEur: 3100, unitCostEurMwh: 100, contractSource: 'contract', complete: true }])
      : err(`Site ${siteId} not found`))],
    query_spot_prices: [{ from: z.string(), to: z.string() }, () => ok(Array.from({ length: 10 }, (_, i) => ({ datetime: new Date(Date.UTC(2026, 10, i + 1, 12)).toISOString(), price_eur_mwh: 80 + (i % 2) * 20 })))],
    query_forward_prices: [{ days: z.number().optional() }, () => ok(forwards || [{ product: 'CAL-27-BL', latest: { tradeDate: '2026-11-30', priceEurMwh: 99 }, first: { tradeDate: '2026-10-20', priceEurMwh: 90 } }])],
    list_subcontractors: [{}, () => ok(subcontractors || [{ id: 1, name: 'Elektro Peeters BV', vatNumber: 'BE0456.789.123', email: 'x@y.be', trades: ['electrical'], active: true }])],
    raise_notification: [{ title: z.string(), body: z.string().optional(), severity: z.string().optional(), siteId: z.number().optional(), href: z.string().optional(), dedupeKey: z.string().optional(), kind: z.string().optional() }, () => ok({ raised: true })],
    create_site: [{ name: z.string(), customerName: z.string().optional(), customerVatNumber: z.string().optional(), address: z.string().optional(), ean: z.string().optional(), maxCapacity: z.number().optional() }, (a) => {
      const hit = a.ean && state.sites.find((s) => s.assets.some((x) => x.ean === a.ean));
      if (hit) return ok({ created: false, siteId: hit.id, name: hit.name, reason: 'a site with this EAN exists' });
      const s = { id: state.nextSiteId++, name: a.name, customer: a.customerName, address: a.address, assets: [{ id: 99, type: 'Grid', ean: a.ean ?? null }], energyContracts: [] };
      state.sites.push(s);
      return ok({ created: true, siteId: s.id, name: s.name });
    }],
    add_site_energy_contract: [{ siteId: z.number(), supplier: z.string(), utility: z.string().optional(), direction: z.string().optional(), priceType: z.string(), startDate: z.string(), endDate: z.string().optional(), signedDate: z.string().optional(), fixedPriceEurMwh: z.number().optional(), indexMultiplier: z.number().optional(), indexAdderEurMwh: z.number().optional(), variableIndex: z.string().optional(), touPeakEurMwh: z.number().optional(), touOffpeakEurMwh: z.number().optional(), fixedMonthlyEur: z.number().optional(), settlementMode: z.string().optional() }, (a) => {
      const s = state.sites.find((x) => x.id === a.siteId);
      if (!s) return err(`Site ${a.siteId} not found`);
      const same = s.energyContracts.find((c) => c.supplier === a.supplier && c.startDate === a.startDate);
      if (same) return ok({ created: false, contractId: same.id, reason: 'already recorded' });
      // Same rule as the EMS tool: an earlier contract that is open-ended or still runs on the new start date.
      const prev = s.energyContracts.find((c) => c.startDate < a.startDate && (!c.endDate || c.endDate >= a.startDate));
      if (prev) prev.endDate = new Date(Date.parse(`${a.startDate}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
      const c = { id: state.nextContractId++, ...a };
      s.energyContracts.push(c);
      return ok({ created: true, contractId: c.id, closedPrevious: prev ? { contractId: prev.id, supplier: prev.supplier, endDate: prev.endDate } : null });
    }],
  };

  const app = express();
  app.use(express.json());
  app.post('/mcp', async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'unauthorized' }, id: null });
    const s = new McpServer({ name: 'fake-ems', version: '0' });
    for (const [name, [shape, fn]] of Object.entries(tools)) {
      if (omit.includes(name)) continue;
      s.registerTool(name, { description: name, inputSchema: shape }, async (args) => { calls.push({ name, args }); return fn(args); });
    }
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { t.close(); s.close(); });
    await s.connect(t);
    await t.handleRequest(req, res, req.body);
  });
  const server = await new Promise((r) => { const x = app.listen(port, host, () => r(x)); });
  return { url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${server.address().port}/mcp`, token, calls, state, close: () => server.close() };
}
