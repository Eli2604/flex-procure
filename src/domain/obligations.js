// Obligations and deadline monitoring. Derives dated obligations from contract
// terms (notice deadline, end date, price-fix windows, advance revisions, offer
// expiry, warranty end) and decides which reminders are due today.

const DAY = 24 * 60 * 60 * 1000;
export const REMINDER_DAYS = Object.freeze([120, 90, 60, 30, 14, 7, 1]);

export function deriveObligations(contract) {
  const out = [];
  const push = (kind, date, title, roles) => date && !Number.isNaN(+new Date(date)) &&
    out.push({ kind, dueDate: iso(date), title, roles, contractId: contract.id });

  if (contract.endDate) {
    push('contract_end', contract.endDate, `Contract with ${contract.supplier || 'supplier'} ends`, ['procurement', 'commercial']);
    if (contract.noticePeriodDays != null) {
      const notice = new Date(+new Date(contract.endDate) - contract.noticePeriodDays * DAY);
      push('notice_deadline', notice,
        `Last day to ${contract.autoRenewal ? 'terminate (tacit renewal otherwise)' : 'confirm renewal'} — ${contract.supplier || ''}`.trim(),
        ['procurement']);
    }
    // Renewal window opens 9 months before end by default: time to tender.
    const window = new Date(+new Date(contract.endDate) - (contract.tenderLeadDays ?? 270) * DAY);
    push('renewal_window', window, `Start tender for renewal of ${contract.supplier || 'contract'}`, ['procurement']);
  }
  for (const w of contract.priceFixWindows || []) {
    push('price_fix', w.deadline, `Price-fixing window (${w.product || 'clicks'}) closes`, ['procurement']);
  }
  if (contract.validUntil) push('offer_expiry', contract.validUntil, `Offer from ${contract.supplier || ''} expires`.trim(), ['procurement', 'commercial']);
  if (contract.warrantyEnd) push('warranty_end', contract.warrantyEnd, `Warranty ends (${contract.assetName || 'asset'})`, ['technical']);
  for (const o of contract.otherObligations || []) push('obligation', o.dueDate, o.description, ['procurement']);
  return out;
}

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

/** Contracts entering their renewal timeframe, sorted by urgency. */
export function renewalTimeframe(contracts, now = new Date(), horizonDays = 365) {
  const t = +startOfDay(now);
  return contracts
    .filter((c) => c.endDate)
    .map((c) => {
      const end = +new Date(c.endDate);
      const notice = end - (c.noticePeriodDays ?? 0) * DAY;
      return {
        id: c.id, supplier: c.supplier, utility: c.utility, siteId: c.siteId,
        endDate: iso(end), noticeDeadline: iso(notice),
        daysToEnd: Math.round((end - t) / DAY), daysToNotice: Math.round((notice - t) / DAY),
        autoRenewal: Boolean(c.autoRenewal),
      };
    })
    .filter((r) => r.daysToEnd >= 0 && r.daysToEnd <= horizonDays)
    .sort((a, b) => a.daysToNotice - b.daysToNotice);
}

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const startOfDay = (d) => { const x = new Date(d); x.setUTCHours(0, 0, 0, 0); return x; };
