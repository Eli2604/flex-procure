// Notification routing: document type / event → roles → users → channels
// (email, in-app notification centre, EMS bell). User preferences decide the
// channels; the routing table decides who cares by default.

import nodemailer from 'nodemailer';
import { Op } from 'sequelize';
import { AppUser, Notification } from '../db/models.js';
import { ems } from '../ems/client.js';
import { config } from '../config.js';
import { getCategories } from '../catalog/categories.js';

export const ROLES = ['procurement', 'commercial', 'finance', 'technical', 'admin'];

export const ROUTING = Object.freeze({
  contract: ['procurement', 'commercial'],
  offer: ['procurement', 'commercial'],
  invoice: ['finance', 'procurement'],
  credit_note: ['finance'],
  advance_payment: ['finance'],
  bank_statement: ['finance'],
  receipt: ['finance', 'technical'],
  works_quote: ['procurement', 'technical'],
  equipment_quote: ['procurement', 'technical'],
  asset_nameplate: ['technical'],
  installation_picture: ['technical'],
  asset_guarantee: ['technical', 'procurement'],
  invoice_differs: ['finance', 'procurement'],
  high_risk: ['procurement', 'commercial'],
  deadline: ['procurement'],
  recommendation: ['procurement', 'commercial'],
  review_needed: ['admin'],
});

let transport;
const mailer = () => (transport ??= config.smtp.host ? nodemailer.createTransport({
  host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
  auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
}) : null);

/** Pure: which users get it, on which channels. Exported for tests. */
export function resolveRecipients(users, { kind, roles, customerId }) {
  const wanted = new Set(roles || ROUTING[kind] || ['admin']);
  return users.filter((u) => {
    const r = u.roles || [];
    if (!r.some((x) => wanted.has(x)) && !r.includes('admin')) return false;
    if (u.docTypes && !u.docTypes.includes(kind)) return false;
    if (u.customerIds && customerId && !u.customerIds.includes(customerId)) return false;
    return true;
  }).map((u) => ({ user: u, channels: { email: true, inapp: true, ems: true, ...(u.channels || {}) } }));
}

/**
 * @param {object} n { kind, title, body, href, severity, roles?, customerId?, siteId?, emsSiteId?, dedupeKey }
 */
export async function notify(n) {
  const users = await AppUser.findAll();
  // A document category's roles come from Settings → Categories (falls back to ROUTING).
  const cat = n.roles ? null : (await getCategories()).find((c) => c.key === n.kind);
  const recipients = resolveRecipients(users.map((u) => u.get({ plain: true })), cat?.roles?.length ? { ...n, roles: cat.roles } : n);
  const link = n.href ? `${config.publicUrl}${config.basePath}${n.href}` : null;
  let emsSent = false;
  for (const { user, channels } of recipients) {
    const key = n.dedupeKey ? `${n.dedupeKey}:${user.id}`.slice(0, 190) : null;
    if (key && await Notification.findOne({ where: { dedupeKey: key } })) continue;
    if (channels.inapp) {
      await Notification.create({ AppUserId: user.id, kind: n.kind, title: n.title, body: n.body, href: n.href, severity: n.severity || 'info', dedupeKey: key });
    }
    if (channels.email && mailer()) {
      await mailer().sendMail({
        from: config.smtp.from, to: user.email, subject: `[FleX Procure] ${n.title}`,
        text: `${n.body || ''}${link ? `\n\nOpen: ${link}` : ''}`,
      }).catch((e) => console.warn(`[notify] mail to ${user.email} failed: ${e.message}`));
    }
    if (channels.ems && !emsSent) {
      // EMS notifications are tenant/site scoped, not per user: send once.
      emsSent = true;
      await ems.notify({ kind: `procure.${n.kind}`, severity: n.severity || 'info', title: n.title, body: n.body, href: link, siteId: n.emsSiteId, dedupeKey: n.dedupeKey });
    }
  }
  return recipients.length;
}

export async function unread(userId, limit = 50) {
  return Notification.findAll({ where: { AppUserId: userId, readAt: { [Op.is]: null } }, order: [['createdAt', 'DESC']], limit });
}
