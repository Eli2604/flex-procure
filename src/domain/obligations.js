// Obligations and deadline monitoring. Derives dated obligations from contract
// terms (notice deadline, end date, tender start, price-fix windows, offer expiry,
// warranty end) and decides which reminders are due today.
//
// Contract dates are calculated, not only copied: the end date follows from the start
// (or signature) plus the term when the contract does not state it, a tacitly renewed
// contract rolls on by its renewal term, and a notice period given in months is counted
// in calendar months. Every calculated date carries a note saying how it was found.

const DAY = 24 * 60 * 60 * 1000;

/** Defaults; Settings → Deadlines & renewals overrides them (services/settings.js). */
export const DEADLINE_DEFAULTS = Object.freeze({
  overviewDays: 60,          // Overview: obligations due within this many days
  renewalHorizonMonths: 12,  // Renewals page: contracts ending within this many months
  tenderLeadMonths: 9,       // start the tender this long before the end (per contract overridable)
  reminderDays: [120, 90, 60, 30, 14, 7, 1],
  defaultRenewalMonths: 12,  // tacit renewal without a stated renewal term
});
export const REMINDER_DAYS = DEADLINE_DEFAULTS.reminderDays;

/** Calendar months, end-of-month safe: 31 Jan + 1 month = 28/29 Feb; 30 Jun − 3 = 30 Mar. */
export function addMonths(date, months) {
  const d = new Date(date); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

const valid = (d) => d && !Number.isNaN(+new Date(d));
const num = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? null : Number(n));
const months = (n) => `${n} month${n === 1 ? '' : 's'}`;

/**
 * The dates that matter for a contract, as of `now`:
 *   start, end (the CURRENT period's end), notice deadline, tender start,
 *   and for each how it was found (`sources`), plus how often it renewed tacitly.
 * A contract term without an end date: end = start (or signature) + term months − 1 day.
 */
export function contractDates(c, now = new Date(), settings = DEADLINE_DEFAULTS) {
  const s = { ...DEADLINE_DEFAULTS, ...settings };
  const sources = {};
  const startRaw = valid(c.startDate) ? c.startDate : valid(c.signedAt) ? c.signedAt : null;
  if (startRaw) sources.start = valid(c.startDate) ? 'stated in the contract' : 'signature date (no start date stated)';
  const term = num(c.termMonths);
  let end = null;
  if (valid(c.endDate)) { end = new Date(c.endDate); sources.end = 'stated in the contract'; }
  else if (startRaw && term) {
    end = new Date(+addMonths(startRaw, term) - DAY);
    sources.end = `calculated: ${valid(c.startDate) ? 'start' : 'signed'} ${iso(startRaw)} + ${months(term)}`;
  }
  // Tacit renewal: once past the end, the contract runs on for another renewal term.
  let renewals = 0;
  const renewTerm = num(c.renewalTermMonths) || (c.autoRenewal ? (term || s.defaultRenewalMonths) : null);
  const today = startOfDay(now);
  if (end && c.autoRenewal && renewTerm > 0) {
    while (end < today && renewals < 100) { end = new Date(+addMonths(+end + DAY, renewTerm) - DAY); renewals++; }
    if (renewals) sources.end = `renewed tacitly ${renewals}× by ${months(renewTerm)}${num(c.renewalTermMonths) ? '' : ' (no renewal term stated: ' + (term ? 'same as the initial term' : 'default') + ')'}; first end ${iso(valid(c.endDate) ? c.endDate : +addMonths(startRaw, term) - DAY)}`;
  }
  let notice = null;
  const nm = num(c.noticePeriodMonths); const nd = num(c.noticePeriodDays);
  if (end && nm != null) { notice = addMonths(+end + DAY, -nm); notice = new Date(+notice - DAY); sources.notice = `${months(nm)} before the end`; }
  else if (end && nd != null) { notice = new Date(+end - nd * DAY); sources.notice = `${nd} days before the end`; }
  const lead = num(c.tenderLeadMonths) ?? s.tenderLeadMonths;
  const tender = end ? addMonths(end, -lead) : null;
  if (tender) sources.tender = `${months(lead)} before the end${num(c.tenderLeadMonths) != null ? ' (set on this contract)' : ''}`;
  return {
    start: startRaw ? iso(startRaw) : null, end: end ? iso(end) : null, noticeDeadline: notice ? iso(notice) : null,
    tenderStart: tender ? iso(tender) : null, renewals, renewalTermMonths: renewTerm, sources,
  };
}

export function deriveObligations(contract, { now = new Date(), settings } = {}) {
  const out = [];
  const push = (kind, date, title, roles) => valid(date) &&
    out.push({ kind, dueDate: iso(date), title, roles, contractId: contract.id });
  const d = contractDates(contract, now, settings);
  const who = contract.supplier || 'supplier';
  if (d.end) {
    push('contract_end', d.end, `Contract with ${who} ends`, ['procurement', 'commercial']);
    if (d.noticeDeadline) {
      push('notice_deadline', d.noticeDeadline,
        `Last day to ${contract.autoRenewal ? 'terminate (tacit renewal otherwise)' : 'confirm renewal'} — ${contract.supplier || ''}`.trim(),
        ['procurement']);
    }
    push('renewal_window', d.tenderStart, `Start tender for renewal of ${contract.supplier || 'contract'}`, ['procurement']);
  }
  for (const w of contract.priceFixWindows || []) {
    push('price_fix', w.deadline, `Price-fixing window (${w.product || 'clicks'}) closes`, ['procurement']);
  }
  if (contract.validUntil) push('offer_expiry', contract.validUntil, `Offer from ${contract.supplier || ''} expires`.trim(), ['procurement', 'commercial']);
  if (contract.warrantyEnd) push('warranty_end', contract.warrantyEnd, `Warranty ends (${contract.assetName || 'asset'})`, ['technical']);
  for (const o of contract.otherObligations || []) push('obligation', o.dueDate, o.description, ['procurement']);
  return out;
}

/** Kinds recalculated from the contract dates (moved when those dates change). */
export const DATE_KINDS = Object.freeze(['contract_end', 'notice_deadline', 'renewal_window']);

/** Which reminders fire today for a list of obligations. */
export function dueReminders(obligations, now = new Date(), days = REMINDER_DAYS) {
  const today = startOfDay(now);
  const fired = [];
  for (const o of obligations) {
    if (o.done) continue;
    const left = Math.round((startOfDay(o.dueDate) - today) / DAY);
    if (days.includes(left) || left === 0) fired.push({ ...o, daysLeft: left });
    else if (left < 0 && !o.overdueNotified) fired.push({ ...o, daysLeft: left, overdue: true });
  }
  return fired;
}

/** Contracts whose end date can't be determined (no end, no term): listed so they don't vanish. */
export const withoutEndDate = (contracts, now = new Date(), settings) => contracts
  .filter((c) => !contractDates(c, now, settings).end)
  .map((c) => ({ id: c.id, supplier: c.supplier, utility: c.utility, siteId: c.siteId }));

/**
 * Contracts entering their renewal timeframe, sorted by urgency. `horizonDays` limits
 * how far ahead the END (of the current period) may lie.
 */
export function renewalTimeframe(contracts, now = new Date(), horizonDays = 365, settings) {
  const t = +startOfDay(now);
  const rows = [];
  for (const c of contracts) {
    const d = contractDates(c, now, settings);
    if (!d.end) continue;
    const end = +new Date(d.end); const notice = d.noticeDeadline ? +new Date(d.noticeDeadline) : end;
    rows.push({
      id: c.id, supplier: c.supplier, utility: c.utility, siteId: c.siteId,
      endDate: d.end, noticeDeadline: iso(notice), tenderStart: d.tenderStart,
      daysToEnd: Math.round((end - t) / DAY), daysToNotice: Math.round((notice - t) / DAY),
      autoRenewal: Boolean(c.autoRenewal), renewals: d.renewals, sources: d.sources,
      noticeKnown: Boolean(d.noticeDeadline),
    });
  }
  return rows.filter((r) => r.daysToEnd >= 0 && r.daysToEnd <= horizonDays).sort((a, b) => a.daysToNotice - b.daysToNotice);
}

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const startOfDay = (d) => { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; };
