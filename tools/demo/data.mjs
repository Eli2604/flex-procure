// Dummy data for the showcase. Every company, address, EAN and figure here is made up;
// nothing comes from a real customer. Shared by the demo EMS (measurements) and the
// seed (documents), so the two tell the same story.

export const TOKEN = 'ems_v1_demo';
export const EAN = { gent: '541448800000990001', brugge: '541448800000990002', oostende: '541448800000990003' };

export const SITES = [
  { id: 21, name: 'Gent – production', customer: 'Bakkerij De Korenaar', address: 'Industrieweg 12, 9000 Gent', assets: [{ id: 210, type: 'Grid', ean: EAN.gent }], energyContracts: [] },
  { id: 22, name: 'Brugge – shop', customer: 'Bakkerij De Korenaar', address: 'Markt 3, 8000 Brugge', assets: [{ id: 220, type: 'Grid', ean: EAN.brugge }], energyContracts: [] },
  { id: 23, name: 'Oostende – hotel', customer: 'Hotel Zeezicht', address: 'Zeedijk 101, 8400 Oostende', assets: [{ id: 230, type: 'Grid', ean: EAN.oostende }], energyContracts: [] },
];

// Monthly consumption shape (share of a year), winter-heavy for the hotel, flat-ish for ovens.
const SHAPE = {
  bakery: [0.088, 0.083, 0.086, 0.082, 0.081, 0.079, 0.077, 0.074, 0.083, 0.087, 0.089, 0.091],
  hotel: [0.095, 0.088, 0.083, 0.076, 0.078, 0.085, 0.096, 0.1, 0.082, 0.074, 0.069, 0.074],
};
export const ANNUAL_MWH = { 21: 420, 22: 58, 23: 310 };
const shapeOf = (id) => (id === 23 ? SHAPE.hotel : SHAPE.bakery);
// A little month-to-month noise that is the same every run.
const wobble = (id, m) => 1 + (((id * 7 + m * 13) % 9) - 4) / 100;

/** Measured import per month (kWh), 2025-01 … 2026-11. */
export function measuredKwh(siteId, month /* 'YYYY-MM' */) {
  const [y, m] = month.split('-').map(Number);
  const growth = y === 2026 ? 1.04 : 1; // a new oven line in 2026
  return Math.round(ANNUAL_MWH[siteId] * 1000 * shapeOf(siteId)[m - 1] * wobble(siteId, m) * growth);
}

export function months(from, to) {
  const out = []; let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

export const UNIT_PRICE = { 21: 118, 22: 126, 23: 109 }; // €/MWh in the current contracts

export const PERIOD_COSTS = Object.fromEntries(SITES.map((s) => [s.id, months('2025-01', '2026-11').map((mo) => {
  const kwh = measuredKwh(s.id, mo);
  return { period: `${mo}-01`, scope: 'site', importKwh: kwh, injectionKwh: s.id === 21 ? Math.round(kwh * 0.06) : 0,
    costEur: Math.round(kwh * UNIT_PRICE[s.id]) / 1000, unitCostEurMwh: UNIT_PRICE[s.id], contractSource: 'contract', complete: true };
})]));

export const FORWARDS = [
  { product: 'BE CAL-27 Base', latest: { tradeDate: '2026-11-30', priceEurMwh: 96.4 }, first: { tradeDate: '2026-10-15', priceEurMwh: 91.2 } },
  { product: 'BE Q1-27 Base', latest: { tradeDate: '2026-11-30', priceEurMwh: 112.8 }, first: { tradeDate: '2026-10-15', priceEurMwh: 104.5 } },
];

export const SUBCONTRACTORS = [
  { id: 7, name: 'Zonnewerk Installaties BV', vatNumber: 'BE0999.111.222', email: 'offerte@zonnewerk.example', trades: ['solar', 'electrical'], active: true },
];
