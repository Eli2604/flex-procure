// Gathers what each page's advice needs (market, site, supplier record, offers, budget) and
// hands it to the rules in domain/advice.js. One entry point per page.

import { Op } from 'sequelize';
import { Contract, Invoice } from '../db/models.js';
import { scopeWhere } from './scope.js';
import * as insights from './insights.js';
import * as quotes from './quotes.js';
import { contractDates } from '../domain/obligations.js';
import { deadlineSettings } from './settings.js';
import * as A from '../domain/advice.js';

const byName = (cards) => Object.fromEntries(cards.map((c) => [c.supplier, c]));
const cardsFor = async () => byName(await insights.supplierScorecards());

export async function adviceFor(topic, { siteId, customerId, utility, id, year } = {}) {
  const scope = { siteId, customerId, utility };
  switch (topic) {
    case 'offers': {
      if (!siteId) return [];
      if (quotes.isCapexArea(utility)) return A.quotesAdvice({ cmp: await quotes.quoteComparison({ siteId, area: utility }), cards: await cardsFor() });
      const u = utility || 'electricity';
      const [rec, comparison, ctx, cards, current] = await Promise.all([
        insights.recommendation({ siteId, utility: u }), insights.offerComparison({ siteId, utility: u }), insights.siteContext(siteId, u), cardsFor(),
        Contract.findOne({ where: { SiteId: siteId, utility: u, kind: 'contract', status: 'active' }, order: [['endDate', 'DESC']] }),
      ]);
      return A.offersAdvice({ rec, comparison, market: ctx.market, cards, current: current && { supplier: current.supplierName } });
    }
    case 'contract': {
      const c = await Contract.findByPk(id);
      if (!c) return [];
      const p = c.get({ plain: true });
      const [comparison, ctx, cards, settings] = await Promise.all([
        p.SiteId ? insights.offerComparison({ siteId: p.SiteId, utility: p.utility, includeSuperseded: true }).catch(() => null) : null,
        insights.siteContext(p.SiteId, p.utility), cardsFor(), deadlineSettings(),
      ]);
      const rows = (comparison?.rows || []).filter((r) => p.kind === 'offer' ? !r.supersededBy || r.id === p.id : true);
      return A.offerAdvice({ c: p, row: rows.find((r) => r.id === p.id), rows: p.kind === 'offer' ? rows : [], market: ctx.market, card: cards[p.supplierName],
        profile: ctx.profile, dates: p.kind === 'contract' ? contractDates({ ...(p.terms || {}), ...p }, new Date(), settings) : null });
    }
    case 'budget': {
      if (!siteId) return [];
      if (quotes.isCapexArea(utility)) {
        const [cap, cmp] = await Promise.all([quotes.capexBudget({ siteId, area: utility, year }), quotes.quoteComparison({ siteId, area: utility, year })]);
        return A.capexAdvice({ cap, quotes: cmp });
      }
      const u = utility || 'electricity';
      const [b, ctx, rec] = await Promise.all([insights.budget({ siteId, utility: u, year: year || new Date().getUTCFullYear() }), insights.siteContext(siteId, u), insights.recommendation({ siteId, utility: u })]);
      return A.budgetAdvice({ b, market: ctx.market, profile: ctx.profile, nextYearVolumeMWh: rec.futureAnnualMWh || null });
    }
    case 'invoices': {
      const [invoices, cards] = await Promise.all([Invoice.findAll({ where: await scopeWhere(scope), attributes: ['id', 'supplierName', 'verificationStatus', 'verification'] }), cardsFor()]);
      return A.invoicesAdvice({ invoices: invoices.map((i) => i.get({ plain: true })), cards });
    }
    case 'renewals': {
      const r = await insights.renewals(scope);
      const contracts = await Contract.findAll({ where: { id: { [Op.in]: r.rows.map((x) => x.id) } }, attributes: ['id', 'SiteId', 'utility'] });
      const offers = await Contract.findAll({ where: { kind: 'offer', status: 'offered' }, attributes: ['SiteId', 'utility', 'supplierName'] });
      // One per supplier: a re-issued offer replaces the earlier one.
      const offersByContract = Object.fromEntries(contracts.map((c) => [c.id, new Set(offers.filter((o) => o.SiteId === c.SiteId && o.utility === c.utility).map((o) => o.supplierName)).size]));
      const [ctx, cards] = await Promise.all([insights.siteContext(siteId, utility || 'electricity'), cardsFor()]);
      return A.renewalsAdvice({ rows: r.rows, market: ctx.market, offersByContract, cards });
    }
    case 'suppliers':
      return A.suppliersAdvice({ cards: await insights.supplierScorecards(scope) });
    default:
      return null;
  }
}
