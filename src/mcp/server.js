// MCP server (Streamable HTTP, stateless) exposing the contract/procurement
// intelligence to Claude and other MCP clients. Same shape as the EMS
// `mcp-http` service: POST /mcp only, bearer token, one McpServer per request.
// It runs beside EMS's MCP rather than inside it because EMS's MCP cannot
// proxy another server; a client simply connects to both.

import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as insights from '../services/insights.js';
import { verifyInvoiceRecord } from '../services/verification.js';
import { Contract, Invoice, Document, Site, Obligation, Asset } from '../db/models.js';
import { config } from '../config.js';

const json = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const utility = z.enum(['electricity', 'gas', 'water', 'heat', 'telecom', 'insurance', 'maintenance']).default('electricity');

export function buildMcp() {
  const s = new McpServer({ name: 'ems-contracts', version: '0.1.0' });

  s.registerTool('list_sites', { description: 'List sites (with customer) known to the contracts service.', inputSchema: {} },
    async () => json(await Site.findAll({ attributes: ['id', 'name', 'emsSiteId', 'address', 'eanCodes', 'CustomerId'] })));

  s.registerTool('search_documents', {
    description: 'Search ingested documents by text, type (contract, offer, invoice, advance_payment, bank_statement, receipt, asset_nameplate, installation_picture, asset_guarantee) or industry.',
    inputSchema: { q: z.string().optional(), docType: z.string().optional(), industry: z.string().optional(), limit: z.number().int().max(100).default(20) },
  }, async (a) => json(await insights.searchDocuments(a)));

  s.registerTool('get_document_extraction', { description: 'Full extracted data of one document.', inputSchema: { id: z.number().int() } },
    async ({ id }) => json((await Document.findByPk(id))?.extraction ?? null));

  s.registerTool('list_contracts', {
    description: 'Contracts and offers with dates, notice period, renewal and risk score.',
    inputSchema: { kind: z.enum(['contract', 'offer']).optional(), siteId: z.number().int().optional() },
  }, async ({ kind, siteId }) => json(await Contract.findAll({
    where: { ...(kind ? { kind } : {}), ...(siteId ? { SiteId: siteId } : {}) },
    attributes: ['id', 'kind', 'status', 'utility', 'supplierName', 'offeredAt', 'validUntil', 'startDate', 'endDate', 'autoRenewal', 'noticePeriodDays', 'riskScore', 'riskLevel', 'SiteId'],
  })));

  s.registerTool('get_contract', { description: 'One contract/offer with full terms, price formula, risk factors and obligations.', inputSchema: { id: z.number().int() } },
    async ({ id }) => json(await Contract.findByPk(id, { include: [Obligation] })));

  s.registerTool('compare_offers', {
    description: 'Compare offers for a site on price (priced on the site volume and current market indices from the EMS), risk and service; returns ranking, best/worst with reasons and a timeline by offered date.',
    inputSchema: { siteId: z.number().int().optional(), utility, periodStart: z.string().optional(), periodEnd: z.string().optional() },
  }, async (a) => json(await insights.offerComparison(a)));

  s.registerTool('budget_status', {
    description: 'Monthly budget vs advance vs actual (EMS/invoice) vs hedged for a site and utility, with variance explained by weather, usage, market and hedge.',
    inputSchema: { siteId: z.number().int(), utility, year: z.number().int().optional() },
  }, async (a) => json(await insights.budget(a)));

  s.registerTool('verify_invoice', {
    description: 'Verify an invoice against EMS-measured energy and the contract formula; returns differing lines with the estimated EUR impact.',
    inputSchema: { invoiceId: z.number().int() },
  }, async ({ invoiceId }) => {
    const i = await Invoice.findByPk(invoiceId);
    return json(i ? await verifyInvoiceRecord(i) : { error: 'not found' });
  });

  s.registerTool('list_invoice_discrepancies', { description: 'Invoices whose verification found differences.', inputSchema: {} },
    async () => json(await Invoice.findAll({ where: { verificationStatus: 'differs' }, attributes: ['id', 'number', 'supplierName', 'periodStart', 'periodEnd', 'totalExclVat', 'verification', 'SiteId'] })));

  s.registerTool('upcoming_deadlines', {
    description: 'Open obligations (notice deadlines, contract ends, price-fix windows, offer expiry, warranty end) within N days, plus the renewal timeframe.',
    inputSchema: { days: z.number().int().default(90) },
  }, async ({ days }) => json({ obligations: await insights.upcomingObligations(days), renewals: await insights.renewals({ horizonDays: Math.max(days, 365) }) }));

  s.registerTool('supplier_scorecards', { description: 'Supplier performance: invoice accuracy, timeliness, disputes, competitiveness, responsiveness.', inputSchema: {} },
    async () => json(await insights.supplierScorecards()));

  s.registerTool('procurement_recommendation', {
    description: 'Procurement recommendation for a site and utility using market evolution, the site profile and planned investments from the EMS, and the existing contract.',
    inputSchema: { siteId: z.number().int(), utility },
  }, async (a) => json(await insights.recommendation(a)));

  s.registerTool('list_assets', { description: 'Assets registered from nameplates / guarantees (brand, serial, warranty end).', inputSchema: { siteId: z.number().int().optional() } },
    async ({ siteId }) => json(await Asset.findAll({ where: siteId ? { SiteId: siteId } : {} })));

  return s;
}

export function startMcp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const authed = (req) => {
    const h = req.headers.authorization || '';
    if (!config.apiToken || !h.startsWith('Bearer ')) return false;
    const a = Buffer.from(h.slice(7)); const b = Buffer.from(config.apiToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  app.post('/mcp', async (req, res) => {
    if (!authed(req)) return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'unauthorized' }, id: null });
    const server = buildMcp();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').end());
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.listen(config.mcpPort, () => console.log(`[mcp] listening on :${config.mcpPort}/mcp`));
}
