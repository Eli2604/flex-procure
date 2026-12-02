import { Op } from 'sequelize';
import { Invoice, Contract, Site, Advance } from '../db/models.js';
import { verifyInvoice } from '../domain/invoices.js';
import { ems } from '../ems/client.js';
import { notify } from '../notify/index.js';

/** Verify a stored invoice against EMS measurement + the contract in force. */
export async function verifyInvoiceRecord(inv) {
  const site = inv.SiteId ? await Site.findByPk(inv.SiteId) : null;
  const contract = await Contract.findOne({
    where: {
      SiteId: inv.SiteId, kind: 'contract', utility: inv.utility,
      ...(inv.periodStart ? { startDate: { [Op.lte]: inv.periodStart } } : {}),
    },
    order: [['startDate', 'DESC']],
  });
  let measured = null;
  let market = null;
  if (site?.emsSiteId && inv.periodStart && inv.periodEnd) {
    [measured, market] = await Promise.all([
      ems.periodEnergy(site.emsSiteId, inv.periodStart, inv.periodEnd),
      ems.market(inv.utility || 'electricity', inv.periodStart, inv.periodEnd),
    ]);
  }
  const advances = inv.periodStart ? await Advance.findAll({
    where: { SiteId: inv.SiteId, utility: inv.utility, periodStart: { [Op.gte]: inv.periodStart }, periodEnd: { [Op.lte]: inv.periodEnd } },
  }) : [];
  const previous = await Invoice.findAll({ where: { SiteId: inv.SiteId, utility: inv.utility, supplierName: inv.supplierName, id: { [Op.ne]: inv.id } }, attributes: ['id', 'number', 'periodStart', 'periodEnd'] });

  const measuredMWh = measured ? (inv.utility === 'gas' ? measured.gasMWh : measured.electricityMWh) : null;
  const result = verifyInvoice(inv.get({ plain: true }), {
    measuredMWh: measuredMWh ?? null,
    contractComponents: contract?.terms?.priceComponents || [],
    capacityKVA: contract?.terms?.capacityKVA ?? null,
    indices: market?.indices || {},
    advancesPaid: inv.advancesDeducted != null && advances.length ? advances.reduce((s, a) => s + Number(a.amount || 0), 0) : null,
    previousInvoices: previous.map((p) => p.get({ plain: true })),
  });
  result.context = { contractId: contract?.id ?? null, measuredCoverage: measured?.coverage ?? null, indices: market?.indices ?? null };
  await inv.update({ verification: result, verificationStatus: result.status, ContractId: contract?.id ?? inv.ContractId });

  if (result.status === 'differs') {
    await notify({
      kind: 'invoice_differs', severity: Math.abs(result.impact) > 500 ? 'critical' : 'warning',
      title: `Invoice ${inv.number} (${inv.supplierName}) differs from EMS: €${result.impact}`,
      body: result.summary, href: `/invoices/${inv.id}`, emsSiteId: site?.emsSiteId, dedupeKey: `invdiff:${inv.id}`,
    });
  }
  return result;
}
