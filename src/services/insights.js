// Read models for the screens, the JSON API and the MCP tools. One function per
// question, so the three surfaces cannot drift apart.

import { scopeWhere } from './scope.js';
import { Op } from 'sequelize';
import {
  Contract, Invoice, Advance, BudgetLine, Hedge, Site, Customer, Supplier, Dispute, Obligation, Document,
} from '../db/models.js';
import { compareOffers, offersForPeriod, offerTimeline, latestPerSupplier } from '../domain/offers.js';
import { budgetSummary } from '../domain/budget.js';
import { supplierScorecard } from '../domain/suppliers.js';
import { recommendProcurement } from '../domain/recommendations.js';
import { renewalTimeframe, withoutEndDate } from '../domain/obligations.js';
import { deadlineSettings } from './settings.js';
import { ems } from '../ems/client.js';

const plain = (rows) => rows.map((r) => r.get({ plain: true }));
const flatten = (c) => ({ ...(c.terms || {}), ...c, supplier: c.supplierName, priceComponents: c.terms?.priceComponents || [] });

export async function siteContext(siteId, utility = 'electricity') {
  const site = siteId ? await Site.findByPk(siteId) : null;
  const [profile, market] = await Promise.all([
    site?.emsSiteId ? ems.profile(site.emsSiteId) : null,
    ems.market(utility),
  ]);
  return { site, profile, market };
}

export async function offerComparison({ siteId, utility = 'electricity', periodStart, periodEnd, weights, includeSuperseded = false }) {
  const where = { kind: 'offer', utility, ...(siteId ? { SiteId: siteId } : {}) };
  let offers = plain(await Contract.findAll({ where, order: [['offeredAt', 'ASC']] })).map(flatten);
  if (periodStart && periodEnd) offers = offersForPeriod(offers, periodStart, periodEnd);
  const { profile, market } = await siteContext(siteId, utility);
  const scores = await supplierServiceScores();
  const ctx = {
    now: new Date(), volumeMWhPerYear: profile?.annualMWh ?? offers[0]?.contractedVolumeMWh ?? 0,
    capacityKVA: profile?.capacityKVA ?? 0, indices: market?.indices || {}, marketVolatility: market?.volatility, supplierScores: scores,
  };
  // Rank each supplier's LATEST offer; earlier versions stay in the timeline.
  const { current, superseded } = latestPerSupplier(offers);
  const ranked = compareOffers(includeSuperseded ? offers : current, ctx, weights);
  const supersededIds = new Map(superseded.map((o) => [o.id, o.supersededBy]));
  for (const r of ranked.rows) if (supersededIds.has(r.id)) r.supersededBy = supersededIds.get(r.id);
  return {
    ...ranked, superseded: superseded.length,
    timeline: offerTimeline(offers, ctx),
    assumptions: { volumeMWhPerYear: ctx.volumeMWhPerYear, indices: ctx.indices },
  };
}

export async function budget({ siteId, utility = 'electricity', year = new Date().getUTCFullYear() }) {
  const site = await Site.findByPk(siteId);
  const from = `${year}-01`; const to = `${year}-12`;
  const [lines, advances, hedges, actuals, dd, contracts] = await Promise.all([
    BudgetLine.findAll({ where: { SiteId: siteId, utility, month: { [Op.between]: [from, to] } } }),
    Advance.findAll({ where: { SiteId: siteId, utility } }),
    Hedge.findAll({ where: { SiteId: siteId, utility } }),
    site?.emsSiteId ? ems.monthlyEnergy(site.emsSiteId, from, to) : null,
    site?.emsSiteId ? ems.degreeDays(site.emsSiteId, from, to) : null,
    // Signed contracts (not offers) for this site and utility: their volume is what is "contracted".
    Contract.findAll({ where: { SiteId: siteId, utility, kind: 'contract', status: { [Op.ne]: 'cancelled' } } }),
  ]);
  const invoiceMonths = await invoiceActuals(siteId, utility, year);
  const months = [];
  for (let i = 1; i <= 12; i++) {
    const month = `${year}-${String(i).padStart(2, '0')}`;
    const b = lines.find((l) => l.month === month);
    const a = actuals?.find((x) => x.month === month && x.utility === utility);
    const inv = invoiceMonths[month];
    const actual = a ? { volume: a.volume, price: a.unitCostEur ?? (a.costEur && a.volume ? a.costEur / a.volume : null), source: a.source || 'ems' }
      : inv ? { ...inv, source: 'invoice' } : null;
    const adv = advances.filter((x) => monthIn(month, x.periodStart, x.periodEnd));
    const advAmount = adv.reduce((s, x) => s + Number(x.amount || 0) / Math.max(1, monthsSpan(x.periodStart, x.periodEnd)), 0);
    const h = hedges.filter((x) => monthIn(month, x.deliveryStart, x.deliveryEnd));
    const hedgeVol = h.reduce((s, x) => s + (x.volumeMWh || 0) / Math.max(1, monthsSpan(x.deliveryStart, x.deliveryEnd)), 0);
    const hedgePrice = hedgeVol ? h.reduce((s, x) => s + (x.price || 0) * (x.volumeMWh || 0), 0) / h.reduce((s, x) => s + (x.volumeMWh || 0), 0) : null;
    const d = dd?.find((x) => x.month === month);
    const cs = contracts.filter((c) => c.terms?.contractedVolumeMWh && monthIn(month, c.startDate, c.endDate));
    const contracted = cs.length ? {
      volume: cs.reduce((sum, c) => sum + Number(c.terms.contractedVolumeMWh) / Math.max(1, monthsSpan(c.startDate, c.endDate)), 0),
      tolerancePct: cs.find((c) => c.terms.volumeTolerancePct != null)?.terms.volumeTolerancePct ?? null,
    } : null;
    months.push({
      contracted,
      month, utility,
      budget: b ? { volume: b.volume, price: b.price, source: b.source } : null,
      advance: { amount: advAmount },
      actual,
      hedge: { volume: hedgeVol, price: hedgePrice },
      degreeDays: d ? { actual: utility === 'electricity' && d.cdd ? d.cdd : d.hdd, normal: utility === 'electricity' && d.cddNormal ? d.cddNormal : d.hddNormal } : null,
      weatherSensitivity: site?.weatherSensitivity?.[utility] ?? (utility === 'gas' ? 0.8 : 0.1),
    });
  }
  return { site: site?.name, utility, year, ...budgetSummary(months.filter((m) => m.budget || m.actual || m.advance.amount || m.contracted)) };
}

async function invoiceActuals(siteId, utility, year) {
  const invs = await Invoice.findAll({ where: { SiteId: siteId, utility, periodStart: { [Op.gte]: `${year}-01-01` } } });
  const out = {};
  for (const i of invs) {
    const energy = (i.lines || []).filter((l) => l.category === 'energy');
    const vol = energy.reduce((s, l) => s + (l.unit?.toLowerCase() === 'kwh' ? (l.quantity || 0) / 1000 : l.quantity || 0), 0);
    const months = Math.max(1, monthsSpan(i.periodStart, i.periodEnd));
    const start = new Date(i.periodStart);
    for (let k = 0; k < months; k++) {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + k, 1));
      const key = d.toISOString().slice(0, 7);
      out[key] = { volume: vol / months, price: vol ? Number(i.totalExclVat || 0) / vol : null };
    }
  }
  return out;
}

export async function supplierServiceScores() {
  const cards = await supplierScorecards();
  return Object.fromEntries(cards.filter((c) => c.score != null).map((c) => [c.supplier, c.score]));
}

export async function supplierScorecards(scope = {}) {
  // Scoped: only the invoices and offers of the chosen site/customer/utility count, and
  // suppliers with nothing in scope drop out.
  const scoped = scope.siteId || scope.customerId || scope.utility;
  const [iw, cw] = scoped ? await Promise.all([scopeWhere(scope), scopeWhere(scope)]) : [undefined, undefined];
  let suppliers = await Supplier.findAll({ include: [{ model: Invoice, where: iw, required: false }, { model: Contract, where: cw, required: false }] });
  if (scoped) suppliers = suppliers.filter((s) => s.Invoices.length || s.Contracts.length);
  const disputes = plain(await Dispute.findAll());
  return suppliers.map((s) => supplierScorecard(s.name, {
    invoices: s.Invoices.map((i) => ({ verification: i.verification, issuedAt: i.issuedAt, periodEnd: i.periodEnd })),
    disputes: disputes.filter((d) => d.SupplierId === s.id),
    offers: s.Contracts.filter((c) => c.kind === 'offer').map((c) => ({ requestedAt: c.terms?.requestedAt, offeredAt: c.offeredAt })),
  })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}

/** Renewal timeframe; horizon defaults to Settings → Deadlines & renewals. */
export async function renewals({ horizonDays, ...scope } = {}) {
  const s = await deadlineSettings();
  const contracts = plain(await Contract.findAll({ where: { kind: 'contract', status: 'active', ...(await scopeWhere(scope)) } })).map(flatten);
  const now = new Date();
  const days = horizonDays || Math.round((+addMonthsUtc(now, s.renewalHorizonMonths) - +now) / 864e5);
  const rows = renewalTimeframe(contracts, now, days, s);
  return { horizonDays: days, horizonMonths: horizonDays ? null : s.renewalHorizonMonths, rows, withoutEndDate: withoutEndDate(contracts, now, s) };
}
const addMonthsUtc = (d, m) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + m); return x; };

export async function upcomingObligations(days, scope = {}) {
  days ||= (await deadlineSettings()).overviewDays;
  const until = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  const where = { done: false, dueDate: { [Op.lte]: until }, ...(await scopeWhere(scope, { utilityField: null })) };
  if (scope.utility) where['$Contract.utility$'] = scope.utility;
  return plain(await Obligation.findAll({ where, order: [['dueDate', 'ASC']], include: [Contract, Site] }));
}

export async function recommendation({ siteId, utility = 'electricity' }) {
  const { profile, market } = await siteContext(siteId, utility);
  const current = await Contract.findOne({ where: { SiteId: siteId, utility, kind: 'contract', status: 'active' }, order: [['endDate', 'DESC']] });
  const offers = await offerComparison({ siteId, utility }).catch(() => null);
  return recommendProcurement({
    now: new Date(), utility, market: market || {}, site: profile || {},
    investments: profile?.plannedInvestments || [], contract: current ? flatten(current.get({ plain: true })) : null,
    offers: offers?.rows?.length ? offers : null,
  });
}

export async function searchDocuments({ q, docType, industry, customerId, siteId, utility, limit = 25 }) {
  const where = await scopeWhere({ siteId, customerId, utility }, { utilityField: 'industry', customerField: 'CustomerId' });
  if (docType) where.docType = docType;
  if (industry) where.industry = industry;
  if (q) where[Op.and] = [{ [Op.or]: [{ title: { [Op.like]: `%${q}%` } }, { summary: { [Op.like]: `%${q}%` } }, { fileName: { [Op.like]: `%${q}%` } }] }];
  return plain(await Document.findAll({ where, order: [['createdAt', 'DESC']], limit, attributes: { exclude: ['extraction'] }, include: [Customer, Site] }));
}

export async function dashboard(scope = {}) {
  const [dw, w] = await Promise.all([scopeWhere(scope, { utilityField: 'industry', customerField: 'CustomerId' }), scopeWhere(scope)]);
  const [docs, review, offers, contracts, differing, obligations] = await Promise.all([
    Document.count({ where: dw }), Document.count({ where: { ...dw, status: { [Op.in]: ['review', 'failed'] } } }),
    Contract.count({ where: { ...w, kind: 'offer', status: 'offered' } }), Contract.count({ where: { ...w, kind: 'contract', status: 'active' } }),
    Invoice.count({ where: { ...w, verificationStatus: 'differs' } }), upcomingObligations(null, scope),
  ]);
  const { overviewDays } = await deadlineSettings();
  return { docs, review, offers, contracts, differing, obligationDays: overviewDays, obligations: obligations.slice(0, 10), renewals: (await renewals(scope)).rows };
}

const monthIn = (m, s, e) => s && e && m >= String(s).slice(0, 7) && m <= String(e).slice(0, 7);
const monthsSpan = (s, e) => {
  if (!s || !e) return 1;
  const a = new Date(s); const b = new Date(e);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
};
