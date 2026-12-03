// Works and equipment quotes for the screens, API and MCP tools: comparison per site and
// area (works, or one equipment kind such as chp or solar), and the investment budget.

import { Op } from 'sequelize';
import { WorksQuote, EquipmentQuote, CapexBudget, Invoice, Site } from '../db/models.js';
import { compareQuotes, scoreQuoteRisk, capacityOf } from '../domain/quotes.js';

export const WORKS_AREAS = ['installation_works'];
export const EQUIPMENT_AREAS = ['solar', 'battery', 'chp', 'hvac', 'ev_charging'];
export const isCapexArea = (a) => WORKS_AREAS.includes(a) || EQUIPMENT_AREAS.includes(a);

// Rated power stated in a works quote's scope ("120 kWp rooftop PV"), so works compare per kWp.
const kwpOf = (s) => { const m = String(s || '').match(/(\d+(?:[.,]\d+)?)\s*kWp?\b/i); return m ? [{ ratedKw: Number(m[1].replace(',', '.')), quantity: 1 }] : []; };

/** One shape for both quote tables. */
export function normalizeQuote(r, type) {
  const q = r.get ? r.get({ plain: true }) : r;
  return type === 'works'
    ? { id: q.id, type, kind: 'works', area: 'installation_works', DocumentId: q.DocumentId, SiteId: q.SiteId, supplier: q.subcontractor, reference: q.reference,
      quotedAt: q.quotedAt, validUntil: q.validUntil, startDate: q.startDate, durationDays: q.durationDays, scope: q.scope, items: kwpOf(q.scope), lines: q.lines || [],
      total: Number(q.totalExclVat) || 0, warrantyMonths: q.warrantyMonths, paymentTerms: q.paymentTerms, clauses: q.clauses || [], status: q.status,
      inEmsRegister: q.emsSubcontractorId ? true : null }
    : { id: q.id, type, kind: 'equipment', area: q.kind, DocumentId: q.DocumentId, SiteId: q.SiteId, supplier: q.supplier, reference: q.reference,
      quotedAt: q.quotedAt, validUntil: q.validUntil, deliveryDate: q.deliveryDate, includesInstallation: q.includesInstallation, items: q.items || [],
      total: Number(q.totalExclVat) || 0, warrantyMonths: q.warrantyMonths, paymentTerms: q.paymentTerms, clauses: q.clauses || [], status: q.status };
}

export async function quotesFor({ siteId, area }) {
  const where = { ...(siteId ? { SiteId: siteId } : {}), status: { [Op.ne]: 'declined' } };
  if (WORKS_AREAS.includes(area)) return (await WorksQuote.findAll({ where, order: [['quotedAt', 'ASC']] })).map((r) => normalizeQuote(r, 'works'));
  return (await EquipmentQuote.findAll({ where: { ...where, kind: area }, order: [['quotedAt', 'ASC']] })).map((r) => normalizeQuote(r, 'equipment'));
}

/** The investment budget for a site/area: chosen year, or the first budgeted year from now on. */
async function budgetRow({ siteId, area, year }) {
  const rows = await CapexBudget.findAll({ where: { SiteId: siteId, area }, order: [['year', 'ASC']] });
  const now = new Date().getUTCFullYear();
  const y = year || rows.find((r) => r.year >= now)?.year || now;
  return { year: y, years: rows.map((r) => r.year), row: rows.find((r) => r.year === y) || null };
}

export async function quoteComparison({ siteId, area, year, weights }) {
  const [quotes, b] = await Promise.all([quotesFor({ siteId, area }), budgetRow({ siteId, area, year })]);
  const budget = b.row ? Number(b.row.amount) : null;
  return { area, year: b.year, budget, ...compareQuotes(quotes, { budget, weights }) };
}

/** One quote with its risk and clause review (document page). */
export async function quoteForDocument(documentId) {
  const w = await WorksQuote.findOne({ where: { DocumentId: documentId } });
  const e = w ? null : await EquipmentQuote.findOne({ where: { DocumentId: documentId } });
  if (!w && !e) return null;
  const q = normalizeQuote(w || e, w ? 'works' : 'equipment');
  return { ...q, risk: scoreQuoteRisk(q), capacity: capacityOf(q.items) };
}

export async function setQuoteStatus(type, id, status) {
  const M = type === 'works' ? WorksQuote : EquipmentQuote;
  const q = await M.findByPk(id);
  if (!q) return null;
  await q.update({ status });
  return normalizeQuote(q, type);
}

/** Investment budget vs quotes, the accepted quote and what has been invoiced. */
export async function capexBudget({ siteId, area, year }) {
  const [site, quotes, b] = await Promise.all([Site.findByPk(siteId), quotesFor({ siteId, area }), budgetRow({ siteId, area, year })]);
  const budget = b.row ? Number(b.row.amount) : null;
  const ranked = compareQuotes(quotes, { budget });
  const accepted = quotes.filter((q) => q.status === 'accepted');
  const committed = accepted.reduce((s, q) => s + q.total, 0);
  const invoices = await Invoice.findAll({ where: { SiteId: siteId, utility: area, issuedAt: { [Op.between]: [`${b.year}-01-01`, `${b.year}-12-31`] } } });
  const invoiced = invoices.reduce((s, i) => s + Number(i.totalExclVat || 0), 0);
  const totals = quotes.map((q) => q.total).filter((x) => x > 0);
  const expected = committed || (totals.length ? Math.min(...totals) : 0);
  return {
    site: site?.name, area, year: b.year, years: b.years, budget, note: b.row?.note || null,
    quotes: { count: totals.length, lowest: totals.length ? Math.min(...totals) : null, highest: totals.length ? Math.max(...totals) : null },
    accepted: accepted.map((q) => ({ id: q.id, type: q.type, DocumentId: q.DocumentId, supplier: q.supplier, total: q.total })),
    committed, invoiced, invoices: invoices.map((i) => ({ id: i.id, number: i.number, supplier: i.supplierName, issuedAt: i.issuedAt, total: Number(i.totalExclVat || 0) })),
    // Remaining after the accepted quote, or — before one is accepted — after the cheapest.
    remaining: budget != null ? budget - expected : null, remainingBasis: committed ? 'accepted' : totals.length ? 'cheapest' : null,
    rows: ranked.rows.map((r) => ({ id: r.id, type: r.type, DocumentId: r.DocumentId, supplier: r.supplier, total: r.total, vsBudget: r.vsBudget, status: r.status, risk: { score: r.risk.score, level: r.risk.level } })),
  };
}

export async function setCapexBudget({ siteId, area, year, amount, note }) {
  const [row] = await CapexBudget.findOrCreate({ where: { SiteId: siteId, area, year }, defaults: { amount, note } });
  await row.update({ amount, note: note ?? row.note });
  return row;
}
