// Keeps each contract's dated obligations in step with its calculated dates.
// Run when a contract is read or accepted, daily (tacit renewals roll on), and when
// Settings → Deadlines & renewals or a contract's own tender lead time changes.
//
// Obligations are moved in place rather than re-created: a reminder already sent for a
// date that didn't change is not sent again, and one ticked off as done stays done.

import { Op } from 'sequelize';
import { Contract, Obligation } from '../db/models.js';
import { deriveObligations, DATE_KINDS } from '../domain/obligations.js';
import { deadlineSettings } from './settings.js';

const flatten = (c) => ({ ...(c.terms || {}), ...c, supplier: c.supplierName });

export async function syncContractObligations(contract, { now = new Date(), settings } = {}) {
  settings ||= await deadlineSettings();
  const c = flatten(contract.get ? contract.get({ plain: true }) : contract);
  const derived = deriveObligations(c, { now, settings }).filter((o) => DATE_KINDS.includes(o.kind));
  const existing = await Obligation.findAll({ where: { ContractId: c.id, kind: { [Op.in]: DATE_KINDS } } });
  let created = 0; let moved = 0;
  for (const o of derived) {
    const same = existing.filter((e) => e.kind === o.kind);
    if (same.some((e) => e.dueDate === o.dueDate)) continue;             // unchanged (open or done)
    const open = same.find((e) => !e.done);
    if (open) { await open.update({ dueDate: o.dueDate, title: o.title, lastReminderDays: null, overdueNotified: false }); moved++; }
    else { await Obligation.create({ ...o, ContractId: c.id, SiteId: c.SiteId ?? null }); created++; }
  }
  return { created, moved };
}

/** All active contracts (daily, and after the settings change). */
export async function syncAllObligations({ now = new Date() } = {}) {
  const settings = await deadlineSettings();
  const contracts = await Contract.findAll({ where: { kind: 'contract', status: 'active' } });
  const total = { contracts: contracts.length, created: 0, moved: 0 };
  for (const c of contracts) {
    const r = await syncContractObligations(c, { now, settings });
    total.created += r.created; total.moved += r.moved;
  }
  return total;
}
