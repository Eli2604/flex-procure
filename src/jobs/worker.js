// Background jobs. Plain intervals with an in-process "running" guard: one
// worker container, and a tick that overruns simply skips the next one.

import { listFolder, readFile, moveTo, mimeFor, ensureCustomerFolders } from '../ingest/nextcloud.js';
import { ingest } from '../ingest/pipeline.js';
import { Obligation, Contract, Site, Customer, WatchFolder } from '../db/models.js';
import { dueReminders } from '../domain/obligations.js';
import { syncAllObligations } from '../services/deadlines.js';
import { deadlineSettings } from '../services/settings.js';
import { notify } from '../notify/index.js';
import { ems, checkEmsSchema } from '../ems/client.js';
import { recommendation } from '../services/insights.js';
import { config } from '../config.js';
import { Op } from 'sequelize';

const jobs = [];
export const status = {};

function every(name, ms, fn, { immediate = true } = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    const t0 = Date.now();
    try {
      const r = await fn();
      status[name] = { ok: true, at: new Date().toISOString(), ms: Date.now() - t0, result: r };
    } catch (e) {
      status[name] = { ok: false, at: new Date().toISOString(), error: e.message };
      console.error(`[job:${name}]`, e);
    } finally { running = false; }
  };
  jobs.push(setInterval(run, ms));
  if (immediate) setTimeout(run, 5000);
  return run;
}

export async function pollNextcloud() {
  if (!config.nextcloud.password) return { skipped: 'NEXTCLOUD_APP_PASSWORD not set' };
  const folders = await WatchFolder.findAll({ where: { enabled: true } });
  const counts = { files: 0, extracted: 0, review: 0, duplicate: 0, failed: 0 };
  for (const folder of folders) {
    const per = { files: 0, extracted: 0, review: 0, duplicate: 0, failed: 0 };
    try {
      const files = await listFolder(folder.get({ plain: true }));
      for (const f of files) {
        const buf = await readFile(f.path);
        const { document, outcome } = await ingest(buf, {
          fileName: f.fileName, mime: mimeFor(f.fileName, f.mime), source: 'nextcloud', sourcePath: f.path,
          customerFolder: f.customerFolder, siteFolder: f.siteFolder, customerId: f.customerId, siteId: f.siteId,
        });
        per.files++; per[outcome]++;
        const year = (document.documentDate || new Date().toISOString()).slice(0, 4);
        const sub = outcome === 'extracted' || outcome === 'duplicate'
          ? `Archive/${document.docType || 'other'}/${year}` : 'Review';
        const moved = await moveTo(f.path, f.base, sub);
        await document.update({ sourcePath: moved });
      }
      await folder.update({ lastPolledAt: new Date(), lastResult: per });
    } catch (e) {
      await folder.update({ lastPolledAt: new Date(), lastResult: { error: e.message } });
    }
    for (const k of Object.keys(counts)) counts[k] += per[k] || 0;
  }
  return { folders: folders.length, ...counts };
}

export async function remindObligations() {
  await syncAllObligations(); // tacit renewals roll on; settings changes move the dates
  const open = await Obligation.findAll({ where: { done: false }, include: [Contract, Site] });
  const due = dueReminders(open.map((o) => o.get({ plain: true })), new Date(), (await deadlineSettings()).reminderDays);
  for (const d of due) {
    const o = open.find((x) => x.id === d.id);
    if (o.lastReminderDays === d.daysLeft) continue;
    await notify({
      kind: 'deadline', roles: d.roles, severity: d.daysLeft <= 7 ? 'critical' : 'warning',
      title: d.overdue ? `OVERDUE: ${d.title}` : `${d.title} in ${d.daysLeft} day(s) (${d.dueDate})`,
      body: [d.Site?.name, d.Contract?.supplierName].filter(Boolean).join(' — '),
      href: d.ContractId ? `/contracts/${d.ContractId}` : '/renewals', emsSiteId: d.Site?.emsSiteId,
      dedupeKey: `obl:${d.id}:${d.daysLeft}`,
    });
    await o.update({ lastReminderDays: d.daysLeft, overdueNotified: d.overdue ? true : o.overdueNotified });
  }
  // Offers past validity flip to expired.
  const today = new Date().toISOString().slice(0, 10);
  const [expired] = await Contract.update({ status: 'expired' }, { where: { kind: 'offer', status: 'offered', validUntil: { [Op.lt]: today } } });
  return { reminders: due.length, expired };
}

/** Mirror EMS customers/sites (and create their Nextcloud folders). */
export async function syncSites() {
  // Re-verify the EMS schema each sync: an EMS upgrade can rename a column under us.
  const link = await checkEmsSchema();
  if (!link.ok) return { skipped: link.reason };
  const sites = await ems.sites();
  if (!sites) return { skipped: 'EMS query failed' };
  let n = 0;
  for (const s of sites) {
    // The MCP link names the customer but has no customer id; matching on a null id
    // would attach every site to whichever customer happens to have none.
    const custName = s.customerName || 'Unknown customer';
    const [cust] = s.customerId != null
      ? await Customer.findOrCreate({ where: { emsCustomerId: s.customerId }, defaults: { name: custName, folder: safe(custName) } })
      : await Customer.findOrCreate({ where: { name: custName }, defaults: { folder: safe(custName) } });
    const [site, created] = await Site.findOrCreate({ where: { emsSiteId: s.id }, defaults: { name: s.name, address: s.address, eanCodes: s.eanCodes || [], CustomerId: cust.id } });
    if (!created) await site.update({ name: s.name, address: s.address, eanCodes: s.eanCodes || site.eanCodes, CustomerId: cust.id });
    if (config.nextcloud.password) await ensureCustomerFolders(cust.folder, [safe(s.name)]).catch((e) => console.warn(`[sync] folders ${cust.folder}: ${e.message}`));
    n++;
  }
  return { sites: n };
}

export async function weeklyRecommendations() {
  const sites = await Site.findAll();
  let n = 0;
  for (const s of sites) {
    for (const utility of ['electricity', 'gas']) {
      const rec = await recommendation({ siteId: s.id, utility });
      const top = rec.recommendations.filter((r) => r.priority === 'high');
      if (!top.length) continue;
      await notify({
        kind: 'recommendation', title: `${s.name} (${utility}): ${top[0].action}`, body: top.map((r) => `• ${r.action} — ${r.why}`).join('\n'),
        href: `/recommendations?site=${s.id}&utility=${utility}`, emsSiteId: s.emsSiteId, dedupeKey: `rec:${s.id}:${utility}:${isoWeek()}`,
      });
      n++;
    }
  }
  return { notified: n };
}

export function startWorker() {
  every('nextcloud-poll', config.nextcloud.pollSeconds * 1000, pollNextcloud);
  every('ems-site-sync', 6 * 3600e3, syncSites);
  every('obligation-reminders', 3600e3, remindObligations);
  every('weekly-recommendations', 7 * 24 * 3600e3, weeklyRecommendations, { immediate: false });
  console.log('[worker] started');
}
export const stopWorker = () => jobs.forEach(clearInterval);

const safe = (s) => String(s || 'Unknown').replace(/[\\/:*?"<>|]/g, '-').trim();
const isoWeek = () => { const d = new Date(); return `${d.getUTCFullYear()}-${Math.ceil(((d - new Date(Date.UTC(d.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7)}`; };
