// Nextcloud folder drop. Convention, under NEXTCLOUD_ROOT (default /Customers):
//
//   /Customers/<Customer>/Inbox/            ← drop here (customer-level)
//   /Customers/<Customer>/<Site>/Inbox/     ← or here (site-level, skips site matching)
//   /Customers/<Customer>/Archive/<type>/<yyyy>/   processed originals move here
//   /Customers/<Customer>/Review/           unreadable / low-confidence / failed
//
// Polling, not webhooks: Nextcloud's webhook_listeners app is optional and the
// QNAP install runs it as a Container Station app we do not control. A PROPFIND
// every two minutes on a handful of Inbox folders is nothing.

import { createClient } from 'webdav';
import path from 'node:path/posix';
import { config } from '../config.js';

let client;
export const dav = () => (client ??= createClient(
  `${config.nextcloud.url}/remote.php/dav/files/${encodeURIComponent(config.nextcloud.user)}`,
  { username: config.nextcloud.user, password: config.nextcloud.password },
));

const ACCEPTED = /\.(pdf|png|jpe?g|webp|gif|txt|csv|eml|docx?)$/i;

/** List every file waiting in an Inbox: [{ path, customerFolder, siteFolder, fileName, size, etag }] */
export async function listInboxes() {
  const root = config.nextcloud.root;
  const out = [];
  const customers = (await dav().getDirectoryContents(root)).filter((e) => e.type === 'directory');
  for (const c of customers) {
    const children = (await dav().getDirectoryContents(c.filename)).filter((e) => e.type === 'directory');
    const inboxes = [];
    for (const ch of children) {
      if (ch.basename === 'Inbox') inboxes.push({ dir: ch.filename, site: null });
      else if (!['Archive', 'Review'].includes(ch.basename)) {
        const sub = `${ch.filename}/Inbox`;
        if (await dav().exists(sub)) inboxes.push({ dir: sub, site: ch.basename });
      }
    }
    for (const ib of inboxes) {
      const files = await dav().getDirectoryContents(ib.dir, { deep: true });
      for (const f of files) {
        if (f.type !== 'file' || !ACCEPTED.test(f.basename)) continue;
        out.push({ path: f.filename, customerFolder: c.basename, siteFolder: ib.site, fileName: f.basename, size: f.size, mime: f.mime, etag: f.etag });
      }
    }
  }
  return out;
}

export const readFile = async (p) => Buffer.from(await dav().getFileContents(p));

export async function moveTo(p, customerFolder, sub) {
  const dir = path.join(config.nextcloud.root, customerFolder, sub);
  await dav().createDirectory(dir, { recursive: true });
  let target = path.join(dir, path.basename(p));
  if (await dav().exists(target)) {
    const ext = path.extname(target);
    target = `${target.slice(0, -ext.length)}-${Date.now()}${ext}`;
  }
  await dav().moveFile(p, target);
  return target;
}

/** Create the folder skeleton for a customer (used by deploy provisioning and on customer sync). */
export async function ensureCustomerFolders(customerFolder, sites = []) {
  const base = path.join(config.nextcloud.root, customerFolder);
  for (const d of ['Inbox', 'Archive', 'Review', ...sites.map((s) => `${s}/Inbox`)]) {
    await dav().createDirectory(path.join(base, d), { recursive: true });
  }
}

export function mimeFor(name, fallback) {
  const ext = name.split('.').pop().toLowerCase();
  return {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
    pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    txt: 'text/plain', csv: 'text/csv', eml: 'message/rfc822',
  }[ext] || fallback || 'application/octet-stream';
}
