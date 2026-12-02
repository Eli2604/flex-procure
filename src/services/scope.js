// The scope chosen in the left panel — one site, or all sites of one customer, and
// optionally one utility — as a Sequelize `where` for any model carrying SiteId.
import { Op } from 'sequelize';
import { Site } from '../db/models.js';

/** Scope from query params: ?site=&customer=&utility= (all optional). */
export const scopeFromQuery = (get) => {
  const n = (k) => (Number.isInteger(Number(get(k))) && Number(get(k)) > 0 ? Number(get(k)) : null);
  return { siteId: n('site'), customerId: n('customer'), utility: get('utility') || null };
};

/**
 * @param scope         { siteId, customerId, utility }
 * @param utilityField  column holding the utility ('utility'; 'industry' for documents; null = none)
 * @param customerField column holding the customer directly (documents), else via its sites
 */
export async function scopeWhere(scope = {}, { utilityField = 'utility', customerField = null } = {}) {
  const w = {};
  if (scope.siteId) w.SiteId = scope.siteId;
  else if (scope.customerId) {
    const ids = (await Site.findAll({ where: { CustomerId: scope.customerId }, attributes: ['id'], raw: true })).map((s) => s.id);
    const bySite = { SiteId: { [Op.in]: ids.length ? ids : [-1] } };
    if (customerField) w[Op.or] = [{ [customerField]: scope.customerId }, bySite];
    else Object.assign(w, bySite);
  }
  if (scope.utility && utilityField) w[utilityField] = scope.utility;
  return w;
}
