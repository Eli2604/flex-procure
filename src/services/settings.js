// App-wide settings stored in the database (AppSetting), with defaults in code.
// Deadlines & renewals: how far ahead the Overview and Renewals pages look, how long
// before a contract ends the tender starts, and on which days reminders go out.

import { AppSetting } from '../db/models.js';
import { DEADLINE_DEFAULTS } from '../domain/obligations.js';

const KEY = 'deadlines';
let cache = null; let cachedAt = 0;

export async function deadlineSettings() {
  if (cache && Date.now() - cachedAt < 60e3) return cache;
  const row = await AppSetting.findOne({ where: { key: KEY } });
  cache = { ...DEADLINE_DEFAULTS, ...(row?.value || {}) }; cachedAt = Date.now();
  return cache;
}

/** Validates and stores; returns { ok, settings } or { ok: false, error }. */
export async function saveDeadlineSettings(input = {}) {
  const int = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
  const next = { ...(await deadlineSettings()) };
  const rules = { overviewDays: [1, 730], renewalHorizonMonths: [1, 60], tenderLeadMonths: [0, 36], defaultRenewalMonths: [1, 120] };
  for (const [k, [min, max]] of Object.entries(rules)) {
    if (input[k] === undefined) continue;
    const n = int(input[k], min, max);
    if (n == null) return { ok: false, error: `${k} must be a whole number from ${min} to ${max}` };
    next[k] = n;
  }
  if (input.reminderDays !== undefined) {
    const list = (Array.isArray(input.reminderDays) ? input.reminderDays : String(input.reminderDays).split(/[\s,;]+/))
      .filter((x) => x !== '').map((x) => int(x, 1, 730));
    if (list.some((x) => x == null)) return { ok: false, error: 'reminder days must be whole numbers from 1 to 730' };
    next.reminderDays = [...new Set(list)].sort((a, b) => b - a);
  }
  const [row] = await AppSetting.findOrCreate({ where: { key: KEY }, defaults: { value: next } });
  await row.update({ value: next });
  cache = next; cachedAt = Date.now();
  return { ok: true, settings: next };
}
