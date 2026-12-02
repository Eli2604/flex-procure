// The contract between this service and the EMS database — every table and
// column we read, in one place. Verified against EMS-project `main` @ ebf7248c
// (github.com/Eli2604/EMS-project, server/src/models/index.js).
//
// It is checked at boot (checkEmsSchema): if an EMS release renames or drops one
// of these, the adapter switches itself off with a message naming the column,
// instead of answering every query with "Unknown column" — and the install
// script grants SELECT on exactly these tables, nothing else.

export const EMS_VERIFIED_AT = { repo: 'https://github.com/Eli2604/EMS-project', ref: 'ebf7248c' };

export const EMS_TABLES = Object.freeze({
  Sites: ['id', 'name', 'address', 'lat', 'lng', 'customerId', 'customer', 'tenantId'],
  Customers: ['id', 'name', 'vatNumber', 'tenantId'],
  Assets: ['id', 'siteId', 'type', 'name', 'ean', 'utilityType', 'controllable', 'tenantId'],
  site_period_costs: ['siteId', 'periodKind', 'periodStart', 'costEur', 'importKwh', 'injectionKwh', 'unitCostEurKwh', 'contractSource', 'complete', 'tenantId'],
  SiteEnergyContracts: ['id', 'siteId', 'supplier', 'startDate', 'endDate', 'priceType', 'variableIndex', 'utilityType', 'tenantId'],
  SpotPrices: ['price', 'datetime', 'biddingZone'],
  TradingProductPrices: ['productName', 'tradeDate', 'settlement', 'last'],
  // The EMS register of firms we buy works from: subcontractor quotes link here.
  Subcontractors: ['id', 'name', 'vatNumber', 'email', 'trades', 'active', 'tenantId'],
});

// The one table we WRITE (INSERT only): the organisation's notification bell.
export const EMS_WRITE_TABLES = Object.freeze({
  Notifications: ['kind', 'severity', 'title', 'body', 'scope', 'dedupeKey', 'audience', 'siteId', 'href', 'tenantId', 'createdAt', 'updatedAt'],
});

/** SQL the install script runs as root on the EMS database. */
export function grantSql(user, host = '%') {
  const q = (s) => `\`${s}\``;
  const lines = Object.keys(EMS_TABLES).map((t) => `GRANT SELECT ON ${q('${DB}')}.${q(t)} TO '${user}'@'${host}';`);
  for (const t of Object.keys(EMS_WRITE_TABLES)) lines.push(`GRANT SELECT (id, dedupeKey), INSERT ON ${q('${DB}')}.${q(t)} TO '${user}'@'${host}';`);
  return lines.join('\n');
}
