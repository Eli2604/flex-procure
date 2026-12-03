// The Offers page's three views (docs/design/advice-offers-proposals.html, round 2):
//   Vendors          — latest offer per supplier for one site, with that supplier's offers over time
//   Price evolution  — every offer in the area, all customers, against the market
//   Price vs risk    — the site's latest offers on two chosen measures
// One shape for supply offers (€/MWh) and works/equipment quotes (€/kW, €/kWh or € total),
// so the page draws both the same way.

import { Contract, Site } from '../db/models.js';
import { compareOffers, latestPerSupplier } from '../domain/offers.js';
import { ems } from '../ems/client.js';
import * as insights from './insights.js';
import * as quotes from './quotes.js';
import { WorksQuote, EquipmentQuote } from '../db/models.js';
import { compareQuotes } from '../domain/quotes.js';

const flatten = (c) => ({ ...(c.terms || {}), ...c, supplier: c.supplierName, priceComponents: c.terms?.priceComponents || [] });
const month = (d) => String(d).slice(0, 7);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

/** Market line: the forward where the EMS has one, else the median offer per month. */
async function marketLine(kind, history, utility) {
  if (kind === 'energy' && utility === 'electricity') {
    const f = await ems.forwardSeries?.().catch(() => null);
    if (f?.points?.length >= 2) return { label: `${f.product} forward (energy only)`, source: 'market', points: f.points };
  }
  // Rolling three-month median: with few quotes a month, a plain monthly median zig-zags.
  const months = [...new Set(history.map((h) => month(h.date)))].sort();
  const near = (m, d) => Math.abs((Number(m.slice(0, 4)) * 12 + Number(m.slice(5))) - (Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)))) <= 1;
  const points = months.map((m) => ({ date: `${m}-15`, value: median(history.filter((h) => near(m, h.date)).map((h) => h.value)) }));
  return points.length >= 2 ? { label: kind === 'capex' ? 'Middle of all quotes (3-month median)' : 'Middle of all offers (3-month median)', source: 'offers', points } : null;
}

export async function offersOverview({ siteId, utility = 'electricity', weights }) {
  return quotes.isCapexArea(utility)
    ? quotesOverview({ siteId, area: utility, weights: weights && { price: weights.price, risk: 1 - Math.min(1, weights.price) } })
    : energyOverview({ siteId, utility, weights });
}

async function energyOverview({ siteId, utility, weights }) {
  const [cmp, all, ctx] = await Promise.all([
    insights.offerComparison({ siteId, utility, weights }),
    Contract.findAll({ where: { kind: 'offer', utility }, include: [Site] }),
    insights.siteContext(siteId, utility),
  ]);
  const offers = all.map((c) => flatten(c.get({ plain: true })));
  // Every offer priced on THIS site's volume, so points over time compare like for like.
  const priced = compareOffers(offers, {
    now: new Date(), volumeMWhPerYear: ctx.profile?.annualMWh ?? cmp.assumptions.volumeMWhPerYear, capacityKVA: ctx.profile?.capacityKVA ?? 0, indices: ctx.market?.indices || {},
  }).rows;
  const byId = new Map(offers.map((o) => [o.id, o]));
  const history = priced.filter((r) => r.offeredAt && r.perMWh).map((r) => {
    const o = byId.get(r.id);
    return { id: r.id, supplier: r.supplier, date: r.offeredAt, value: r.perMWh, site: o.Site?.name || null, thisSite: o.SiteId === siteId, href: `#/contract?id=${r.id}` };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const rows = cmp.rows.filter((r) => !r.supersededBy).map((r) => {
    const o = byId.get(r.id) || {};
    const renew = o.autoRenewal ? (o.renewalTermMonths || 12) : 0;
    return {
      id: r.id, supplier: r.supplier, href: `#/contract?id=${r.id}`, offeredAt: r.offeredAt, expired: r.expired, status: o.status,
      price: r.perMWh, amount: r.annualCost, amountLabel: '€/year', risk: { score: r.risk.score, level: r.risk.level }, score: r.total,
      metrics: { price: r.perMWh, amount: r.annualCost, risk: r.risk.score, service: r.scores.service, band: o.volumeTolerancePct ?? null, renew, term: r.period.months },
      facts: [['Volume band', o.volumeTolerancePct != null ? `±${o.volumeTolerancePct}%` : '—'], ['Tacit renewal', renew ? `${renew} months` : 'no'], ['Service', String(r.scores.service)]],
    };
  });
  return {
    kind: 'energy', area: utility, unit: '€/MWh', unitNote: 'all-in, priced on this site’s volume', rows,
    best: cmp.best, cheapest: cheapestOf(rows), spread: cmp.spread, assumptions: cmp.assumptions,
    history, market: await marketLine('energy', history, utility),
    metrics: { price: ['€/MWh all-in', 'low'], amount: ['€ per year', 'low'], risk: ['Risk score', 'low'], service: ['Supplier service', 'high'], band: ['Volume band ±%', 'high'], renew: ['Tacit renewal (months)', 'low'], term: ['Term (months)', 'low'] },
  };
}

async function quotesOverview({ siteId, area, weights }) {
  const cmp = await quotes.quoteComparison({ siteId, area, weights });
  // Every quote in the area, all sites, on the same basis as the comparison.
  const isWorks = quotes.WORKS_AREAS.includes(area);
  const raw = isWorks ? await WorksQuote.findAll({ include: [Site] }) : await EquipmentQuote.findAll({ where: { kind: area }, include: [Site] });
  const allQ = raw.map((r) => ({ ...quotes.normalizeQuote(r, isWorks ? 'works' : 'equipment'), siteName: r.Site?.name || null }));
  const priced = compareQuotes(allQ, {}).rows;
  const basis = cmp.basis || 'total';
  const val = (r) => (basis === 'perKw' ? r.perKw : basis === 'perKwh' ? r.perKwh : r.total);
  const history = priced.filter((r) => r.quotedAt && val(r)).map((r) => ({
    id: r.id, supplier: r.supplier, date: r.quotedAt, value: val(r), site: r.siteName, thisSite: r.SiteId === siteId, href: `#/document?id=${r.DocumentId}`,
  })).sort((a, b) => a.date.localeCompare(b.date));
  const unit = basis === 'perKw' ? (isWorks || area === 'solar' ? '€/kWp' : area === 'chp' ? '€/kWe' : '€/kW') : basis === 'perKwh' ? '€/kWh' : '€';
  const rows = cmp.rows.map((r) => ({
    id: r.id, type: r.type, supplier: r.supplier, href: `#/document?id=${r.DocumentId}`, offeredAt: r.quotedAt, expired: r.expired, status: r.status,
    price: val(r), amount: r.total, amountLabel: 'total excl. VAT', risk: { score: r.risk.score, level: r.risk.level }, score: r.total_score, vsBudget: r.vsBudget,
    metrics: { price: val(r), amount: r.total, risk: r.risk.score, warranty: r.warrantyMonths ?? null, adv: r.advancePct ?? null },
    facts: [['Warranty', r.warrantyMonths ? `${r.warrantyMonths} months` : '—'], ['Paid at order', r.advancePct != null ? `${r.advancePct}%` : '—'], ['vs budget', r.vsBudget == null ? '—' : `${r.vsBudget > 0 ? '+' : ''}${Math.round(r.vsBudget).toLocaleString('nl-BE')} €`]],
  }));
  return {
    kind: 'capex', area, unit, unitNote: basis === 'total' ? 'total excl. VAT' : `${unit}, total excl. VAT ÷ rated ${basis === 'perKwh' ? 'storage' : 'power'}`, rows,
    best: cmp.best, cheapest: cmp.cheapest, spread: cmp.spread, budget: cmp.budget, year: cmp.year, weights: cmp.weights,
    history, market: await marketLine('capex', history, area),
    metrics: { price: [basis === 'total' ? 'Total excl. VAT' : unit, 'low'], amount: ['Total excl. VAT', 'low'], risk: ['Risk score', 'low'], warranty: ['Warranty (months)', 'high'], adv: ['Paid at order %', 'low'] },
  };
}

function cheapestOf(rows) {
  const c = rows.filter((r) => r.amount > 0 && !r.expired).sort((a, b) => a.amount - b.amount)[0];
  return c ? { id: c.id, supplier: c.supplier } : null;
}

export { latestPerSupplier };
