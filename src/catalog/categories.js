// Document categories: built-in defaults + whatever an admin configures
// (Settings → Categories). The DB row wins; built-ins are seeded once and can be
// disabled or re-labelled but not deleted (the domain logic reads their blocks).
//
// icon: a key of the sprite in web/public/index.html (#cat-<icon>).
// roles: who is notified by default when one arrives.
// fields: extra data to extract for this category: [{ key, label, description }].

import { DocCategory } from '../db/models.js';

export const ICONS = ['contract', 'offer', 'invoice', 'credit', 'advance', 'bank', 'receipt', 'works', 'nameplate', 'photo', 'guarantee', 'mail', 'other', 'tag', 'shield', 'truck', 'tool', 'leaf', 'equipment'];

export const BUILTIN_CATEGORIES = [
  { key: 'contract', label: 'Contract', icon: 'contract', roles: ['procurement', 'commercial'], description: 'Signed supply or service agreement' },
  { key: 'offer', label: 'Offer', icon: 'offer', roles: ['procurement', 'commercial'], description: 'Price offer / quotation from a supplier for energy, telecom, insurance, …' },
  { key: 'invoice', label: 'Invoice', icon: 'invoice', roles: ['finance', 'procurement'], description: 'Bill for a period, including settlement invoices' },
  { key: 'credit_note', label: 'Credit note', icon: 'credit', roles: ['finance'], description: 'Credit note refunding an earlier invoice' },
  { key: 'advance_payment', label: 'Advance payment', icon: 'advance', roles: ['finance'], description: 'Letter or invoice setting periodic advance (voorschot) amounts' },
  { key: 'bank_statement', label: 'Bank statement', icon: 'bank', roles: ['finance'], description: 'Account statement with transactions' },
  { key: 'receipt', label: 'Receipt / purchase', icon: 'receipt', roles: ['finance', 'technical'], description: 'Till receipt or purchase document with items' },
  { key: 'works_quote', label: 'Subcontractor quote', icon: 'works', roles: ['procurement', 'technical'], description: 'Quote from a subcontractor for installation, maintenance or civil works' },
  { key: 'equipment_quote', label: 'Equipment quote', icon: 'equipment', roles: ['procurement', 'technical'], description: 'Quote or order for equipment for a site: solar panels, inverters, a CHP (WKK) unit, batteries, heat pumps, chargers' },
  { key: 'asset_nameplate', label: 'Asset nameplate', icon: 'nameplate', roles: ['technical'], description: 'Photo of a type plate: brand, model, serial, ratings' },
  { key: 'installation_picture', label: 'Installation picture', icon: 'photo', roles: ['technical'], description: 'Photo of an installation on site' },
  { key: 'asset_guarantee', label: 'Guarantee', icon: 'guarantee', roles: ['technical', 'procurement'], description: 'Warranty certificate or guarantee terms for equipment' },
  { key: 'correspondence', label: 'Correspondence', icon: 'mail', roles: ['procurement'], description: 'Letter or e-mail without a more specific category' },
].map((c) => ({ ...c, builtin: true, enabled: true, fields: [] }));

let cache = null;
let cachedAt = 0;

export async function seedCategories() {
  for (const c of BUILTIN_CATEGORIES) {
    await DocCategory.findOrCreate({ where: { key: c.key }, defaults: c });
  }
}

/** All categories (enabled and disabled), cached 30 s. Falls back to built-ins without a DB. */
export async function getCategories({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cachedAt < 30000) return cache;
  try {
    const rows = await DocCategory.findAll({ order: [['builtin', 'DESC'], ['label', 'ASC']] });
    cache = rows.length ? rows.map((r) => r.get({ plain: true })) : BUILTIN_CATEGORIES;
  } catch {
    cache = BUILTIN_CATEGORIES;
  }
  cachedAt = Date.now();
  return cache;
}
export const invalidateCategories = () => { cache = null; };

export async function enabledCategories() {
  return (await getCategories()).filter((c) => c.enabled);
}

/** Model instructions describing the categories and their extra fields. */
export function categoryInstructions(cats) {
  const lines = cats.map((c) => {
    const f = (c.fields || []).filter((x) => x.key);
    return `- ${c.key}: ${c.label} — ${c.description || ''}${f.length ? `\n    extra fields (customFields): ${f.map((x) => `${x.key} = ${x.label}${x.description ? ` (${x.description})` : ''}`).join('; ')}` : ''}`;
  });
  return `Categories (docType) — choose the best match, or "other":\n${lines.join('\n')}\nFill customFields only with the extra fields listed for the chosen category (key exactly as given, value as text, null if absent).`;
}

export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
