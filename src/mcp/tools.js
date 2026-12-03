// The one list of tools FleX Procure exposes to chat assistants. Served twice
// from this list, so the two can never disagree:
//   • MCP (Streamable HTTP)   POST /mcp            — Claude, MCP-capable clients
//   • OpenAPI tool server     GET  /openapi.json   — Open WebUI (EMS chat), any
//                             POST /tools/<name>     OpenAPI tool-calling client

import * as quotesSvc from '../services/quotes.js';
import { z } from 'zod';
import * as insights from '../services/insights.js';
import { verifyInvoiceRecord } from '../services/verification.js';
import { Contract, Invoice, Document, Site, Obligation, Asset, WorksQuote, EquipmentQuote } from '../db/models.js';

const utility = z.enum(['electricity', 'gas', 'water', 'heat', 'telecom', 'insurance', 'maintenance']).default('electricity');

export const TOOLS = [
  { name: 'list_sites', description: 'List the customer sites known to FleX Procure (id, name, EMS site id, address, EAN codes).', input: {},
    run: () => Site.findAll({ attributes: ['id', 'name', 'emsSiteId', 'address', 'eanCodes', 'CustomerId'] }) },
  { name: 'search_documents', description: 'Search filed documents by text, category (contract, offer, invoice, works_quote, receipt, …) or industry.',
    input: { q: z.string().optional(), docType: z.string().optional(), industry: z.string().optional(), limit: z.number().int().max(100).default(20) },
    run: (a) => insights.searchDocuments(a) },
  { name: 'get_document_extraction', description: 'All data extracted from one document, including configured extra fields.', input: { id: z.number().int() },
    run: async ({ id }) => (await Document.findByPk(id))?.extraction ?? null },
  { name: 'list_contracts', description: 'Contracts and offers with dates, notice period, renewal and risk score.',
    input: { kind: z.enum(['contract', 'offer']).optional(), siteId: z.number().int().optional() },
    run: ({ kind, siteId }) => Contract.findAll({
      where: { ...(kind ? { kind } : {}), ...(siteId ? { SiteId: siteId } : {}) },
      attributes: ['id', 'kind', 'status', 'utility', 'supplierName', 'offeredAt', 'validUntil', 'startDate', 'endDate', 'autoRenewal', 'noticePeriodDays', 'riskScore', 'riskLevel', 'SiteId'],
    }) },
  { name: 'get_contract', description: 'One contract or offer: full terms, price formula, risk factors, obligations.', input: { id: z.number().int() },
    run: ({ id }) => Contract.findByPk(id, { include: [Obligation] }) },
  { name: 'review_contract_clauses', description: 'Clause-by-clause review of a contract or offer: each clause with article, text, exposure score 0-10, why it matters and what to ask in negotiation.',
    input: { id: z.number().int() },
    run: async ({ id }) => { const c = await Contract.findByPk(id); return c ? { supplier: c.supplierName, kind: c.kind, riskScore: c.riskScore, clauses: c.clauseRisks || [] } : null; } },
  { name: 'compare_offers', description: "Compare a site's offers on price (on the site's EMS volume and market indices), risk and service; best/worst with reasons, timeline by offered date.",
    input: { siteId: z.number().int().optional(), utility, periodStart: z.string().optional(), periodEnd: z.string().optional() },
    run: (a) => insights.offerComparison(a) },
  { name: 'budget_status', description: 'Monthly budget vs advance vs actual vs hedged for a site and utility, in € and in volume, with the difference explained (weather, usage, market, hedge).',
    input: { siteId: z.number().int(), utility, year: z.number().int().optional() },
    run: (a) => insights.budget(a) },
  { name: 'verify_invoice', description: 'Check an invoice line by line against EMS-measured energy and the contract: billed vs expected quantity, unit price and amount per line, plus missing or unexplained charges.',
    input: { invoiceId: z.number().int() },
    run: async ({ invoiceId }) => { const i = await Invoice.findByPk(invoiceId); return i ? verifyInvoiceRecord(i) : { error: 'not found' }; } },
  { name: 'list_invoice_discrepancies', description: 'Invoices whose check found differences, with the estimated impact.', input: {},
    run: () => Invoice.findAll({ where: { verificationStatus: 'differs' }, attributes: ['id', 'number', 'supplierName', 'periodStart', 'periodEnd', 'totalExclVat', 'verification', 'SiteId'] }) },
  { name: 'upcoming_deadlines', description: 'Open obligations (notice deadlines, contract ends, price-fix windows, offer expiry, warranty end) within N days, and the renewal timeframe.',
    input: { days: z.number().int().default(90) },
    run: async ({ days }) => ({ obligations: await insights.upcomingObligations(days), renewals: await insights.renewals({ horizonDays: days ? Math.max(days, 365) : null }) }) },
  { name: 'compare_quotes', description: 'Works or equipment quotes for one site, ranked on price (per kW/kWh where the quotes give capacity) and risk (advance payment, warranty, delivery, price revision, clauses), against the investment budget.',
    input: { siteId: z.number().int(), area: z.enum(['installation_works', 'solar', 'battery', 'chp', 'hvac', 'ev_charging']), year: z.number().int().optional() },
    run: ({ siteId, area, year }) => quotesSvc.quoteComparison({ siteId, area, year }) },
  { name: 'investment_budget', description: 'Investment budget for works or one equipment kind at a site: budget, quotes received, accepted quote, invoiced, remaining.',
    input: { siteId: z.number().int(), area: z.enum(['installation_works', 'solar', 'battery', 'chp', 'hvac', 'ev_charging']), year: z.number().int().optional() },
    run: ({ siteId, area, year }) => quotesSvc.capexBudget({ siteId, area, year }) },
  { name: 'supplier_scorecards', description: 'Supplier performance: invoice accuracy, timeliness, disputes, competitiveness, responsiveness.', input: {},
    run: () => insights.supplierScorecards() },
  { name: 'procurement_recommendation', description: 'Procurement advice for a site and utility from market evolution, the site profile and planned investments in the EMS, and the current contract.',
    input: { siteId: z.number().int(), utility }, run: (a) => insights.recommendation(a) },
  { name: 'list_equipment_quotes', description: 'Quotes and orders for equipment bought for a site: solar panels, CHP (WKK) units, batteries, heat pumps, chargers — supplier, items with power/capacity, total, validity.',
    input: { siteId: z.number().int().optional(), kind: z.enum(['solar', 'battery', 'chp', 'hvac', 'ev_charging', 'other']).optional() },
    run: ({ siteId, kind }) => EquipmentQuote.findAll({ where: { ...(siteId ? { SiteId: siteId } : {}), ...(kind ? { kind } : {}) } }) },
  { name: 'list_works_quotes', description: 'Quotes from subcontractors for works, with whether the firm is in the EMS subcontractor register.',
    input: { siteId: z.number().int().optional() },
    run: ({ siteId }) => WorksQuote.findAll({ where: siteId ? { SiteId: siteId } : {} }) },
  { name: 'list_assets', description: 'Assets registered from nameplates and guarantees (brand, serial, warranty end).', input: { siteId: z.number().int().optional() },
    run: ({ siteId }) => Asset.findAll({ where: siteId ? { SiteId: siteId } : {} }) },
];

/** OpenAPI 3.1 document for the tools (one POST operation per tool). */
export function openApiSpec(serverUrl) {
  const paths = {};
  for (const t of TOOLS) {
    const schema = z.toJSONSchema(z.object(t.input));
    delete schema.$schema;
    paths[`/tools/${t.name}`] = {
      post: {
        operationId: t.name, summary: t.description, description: t.description,
        requestBody: { required: false, content: { 'application/json': { schema } } },
        responses: { 200: { description: 'Result', content: { 'application/json': { schema: {} } } } },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'FleX Procure tools', version: '0.1.0', description: 'Contracts, offers, invoices, budgets and supplier data from FleX Procure.' },
    servers: serverUrl ? [{ url: serverUrl }] : undefined,
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearer: [] }],
    paths,
  };
}
