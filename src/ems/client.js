// Client for the EMS "contracts bridge" (server/src/routes/contractsBridge.js in
// the EMS repo). One narrow, versioned surface instead of scraping half a dozen
// licence-gated dashboard routes whose shapes change with the UI.
//
// Auth: an `ems_v1_` platform token minted at /admin/tokens with the scopes
// `readSite`, `readEnergy`, `readAnalysis` (+ `notify:write` for notifications).
// Every call degrades to null on failure: the contracts app must keep working
// (with "unverified" results) when EMS is down, the same property EMS keeps
// towards its own database.

import { config } from '../config.js';

async function call(path, { method = 'GET', body } = {}) {
  if (!config.ems.token) return null;
  try {
    const res = await fetch(`${config.ems.url}/api/contracts-bridge/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.ems.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) { console.warn(`[ems] ${method} ${path} → ${res.status}`); return null; }
    return await res.json();
  } catch (e) {
    console.warn(`[ems] ${method} ${path} failed: ${e.message}`);
    return null;
  }
}

export const ems = {
  /** [{ id, name, customerId, customerName, address, eanCodes }] */
  sites: () => call('/sites'),
  /** Monthly measured energy: [{ month:'2026-01', utility, volume, unit, costEur, unitCostEur, source }] */
  monthlyEnergy: (siteId, from, to) => call(`/sites/${siteId}/monthly?from=${from}&to=${to}`),
  /** Energy over an exact interval (invoice period): { electricityMWh, gasMWh, injectionMWh, coverage } */
  periodEnergy: (siteId, from, to) => call(`/sites/${siteId}/period?from=${from}&to=${to}`),
  /** Market snapshot: { indices:{EPEX_DA, TTF_DA, ENDEX_CAL...}, forwardCurve:[...], volatility, trend30dPct } */
  market: (utility = 'electricity', from, to) => call(`/market?utility=${utility}${from ? `&from=${from}&to=${to}` : ''}`),
  /** Degree days: [{ month, hdd, hddNormal, cdd, cddNormal }] */
  degreeDays: (siteId, from, to) => call(`/sites/${siteId}/degree-days?from=${from}&to=${to}`),
  /** Site profile: { annualMWh, flexibleSharePct, assets:[...], plannedInvestments:[...] } */
  profile: (siteId) => call(`/sites/${siteId}/profile`),
  /** Current energy contract as EMS knows it (SiteEnergyContracts) */
  energyContract: (siteId) => call(`/sites/${siteId}/energy-contract`),
  /** Raise an in-app notification in EMS for a tenant/site. */
  notify: (n) => call('/notifications', { method: 'POST', body: n }),
};
