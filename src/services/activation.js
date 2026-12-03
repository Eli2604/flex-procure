// "Accept this offer as the new contract" / "Activate this contract in the EMS".
//
// 1. An offer becomes a contract here (the offer is marked accepted, a contract
//    row is created from its terms; renewals of the same supplier/utility end).
// 2. The contract is pushed to the EMS over its MCP: the site is created first
//    when it is not in the EMS yet, then the energy contract is recorded and the
//    previous open contract for that utility is ended the day before.
// Every step's outcome is stored on the contract (emsContractId / emsSyncError),
// so the page can show what happened and the push can be retried.

import { Contract, Site, Customer, Obligation } from '../db/models.js';
import { ems } from '../ems/client.js';
import { offerToEmsContract, siteForEms } from '../ems/contractMapping.js';
import { deriveObligations, DATE_KINDS } from '../domain/obligations.js';
import { syncContractObligations } from './deadlines.js';
import { notify } from '../notify/index.js';

export async function acceptOffer(offerId, { by } = {}) {
  const offer = await Contract.findByPk(offerId);
  if (!offer) return { ok: false, status: 404, error: 'offer not found' };
  if (offer.kind !== 'offer') return { ok: false, status: 400, error: 'only an offer can be accepted' };
  const existing = await Contract.findOne({ where: { acceptedFrom: offer.id } });
  const contract = existing || await Contract.create({
    kind: 'contract', status: 'active', acceptedFrom: offer.id, SiteId: offer.SiteId, SupplierId: offer.SupplierId,
    DocumentId: offer.DocumentId, utility: offer.utility, supplierName: offer.supplierName, reference: offer.reference,
    signedAt: new Date().toISOString().slice(0, 10), startDate: offer.startDate, endDate: offer.endDate,
    autoRenewal: offer.autoRenewal, noticePeriodDays: offer.noticePeriodDays, terms: offer.terms,
    riskScore: offer.riskScore, riskLevel: offer.riskLevel, riskFactors: offer.riskFactors, clauseRisks: offer.clauseRisks,
  });
  await offer.update({ status: 'accepted' });
  if (!existing) {
    for (const o of deriveObligations({ ...(offer.terms || {}), id: contract.id, supplier: offer.supplierName })) {
      if (o.kind !== 'offer_expiry' && !DATE_KINDS.includes(o.kind)) await Obligation.create({ ...o, ContractId: contract.id, SiteId: offer.SiteId });
    }
    await syncContractObligations(contract);
    // The contract it renews, if any, ends when this one starts.
    if (offer.startDate) {
      const prev = await Contract.findAll({ where: { kind: 'contract', status: 'active', SiteId: offer.SiteId, utility: offer.utility } });
      for (const p of prev) if (p.id !== contract.id && (!p.endDate || p.endDate >= offer.startDate)) await p.update({ status: 'ended' });
    }
  }
  const push = await pushToEms(contract.id, { by });
  return { ok: true, contractId: contract.id, push };
}

export async function pushToEms(contractId, { by } = {}) {
  const c = await Contract.findByPk(contractId, { include: [Site] });
  if (!c) return { ok: false, error: 'contract not found' };
  if (c.kind !== 'contract') return { ok: false, error: 'only a contract can be sent to the EMS (accept the offer first)' };
  const map = offerToEmsContract(c.terms || {}, { utility: c.utility, supplier: c.supplierName });
  if (!map.ok) {
    await c.update({ emsSyncError: map.reason, emsSyncNotes: [] });
    return { ok: false, error: map.reason };
  }
  let site = c.Site;
  const notes = [...map.notes];
  if (!site) {
    await c.update({ emsSyncError: 'The contract is not linked to a site — assign one first.' });
    return { ok: false, error: 'The contract is not linked to a site — assign one first.' };
  }
  // The site must exist in the EMS: create it when it doesn't.
  if (!site.emsSiteId) {
    const customer = site.CustomerId ? await Customer.findByPk(site.CustomerId) : null;
    const created = await ems.createSite(siteForEms(site, customer, c.terms || {}));
    if (!created.ok) { await c.update({ emsSyncError: `Creating the site in the EMS failed: ${created.error}` }); return { ok: false, error: created.error }; }
    // The EMS may answer with an EXISTING site (same EAN) that another site here is
    // already linked to: two local records for one connection. Say so; don't guess.
    const twin = await Site.findOne({ where: { emsSiteId: created.siteId } });
    if (twin && twin.id !== site.id) {
      const msg = `The EMS already knows this connection as site #${created.siteId}, which is linked here to "${twin.name}". Merge "${site.name}" into it (or correct the EAN), then send again.`;
      await c.update({ emsSyncError: msg });
      return { ok: false, error: msg };
    }
    await site.update({ emsSiteId: created.siteId });
    notes.push(created.created ? `Site created in the EMS (id ${created.siteId}).` : `Linked to the existing EMS site with this EAN (id ${created.siteId}).`);
  }
  const res = await ems.addEnergyContract({ siteId: site.emsSiteId, ...map.args });
  if (!res.ok) { await c.update({ emsSyncError: res.error, emsSyncNotes: notes }); return { ok: false, error: res.error, notes }; }
  if (res.closedPrevious) notes.push(`Previous EMS contract (${res.closedPrevious.supplier}) now ends ${res.closedPrevious.endDate}.`);
  if (res.created === false) notes.push('The EMS already had this contract; nothing duplicated.');
  await c.update({ emsContractId: res.contractId, emsSyncedAt: new Date(), emsSyncError: null, emsSyncNotes: notes });
  await notify({
    kind: 'contract', title: `${c.supplierName} ${c.utility} contract is now priced in the EMS`,
    body: [`From ${c.startDate}${c.endDate ? ` to ${c.endDate}` : ''}.`, ...notes, by ? `Accepted by ${by}.` : ''].filter(Boolean).join('\n'),
    href: `/contracts/${c.id}`, emsSiteId: site.emsSiteId, dedupeKey: `emspush:${c.id}:${res.contractId}`,
  });
  return { ok: true, emsSiteId: site.emsSiteId, emsContractId: res.contractId, notes };
}
