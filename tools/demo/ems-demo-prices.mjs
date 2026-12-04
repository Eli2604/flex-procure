// Dummy market prices for the EMS demo: one year of quarter-hourly day-ahead and imbalance
// prices for zone BE, so the EMS's simulations have a priced year to work on (its own fixture
// prices may be missing). Deterministic (seeded), so every demo shows the same figures.
// Shape: winter dearer than summer; morning and evening peaks; a solar dip at midday from
// spring to autumn that goes below zero on the sunniest days. Never real market data.
//
//   node tools/demo/ems-demo-prices.mjs [year] | docker exec -i ems-demo-db mariadb -u… ems
const YEAR = Number(process.argv[2] || 2025);
let seed = YEAR;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = (h, mid, w) => Math.exp(-(((h - mid) / w) ** 2));

const rows = []; const imb = [];
for (let t = Date.UTC(YEAR, 0, 1); t < Date.UTC(YEAR + 1, 0, 1); t += 15 * 60e3) {
  const d = new Date(t); const doy = Math.floor((t - Date.UTC(YEAR, 0, 1)) / 864e5); const h = d.getUTCHours() + d.getUTCMinutes() / 60 + 1; // ≈ local
  const season = Math.cos(((doy - 15) / 365) * 2 * Math.PI);           // +1 mid-January, −1 mid-July
  const sun = Math.max(0, -season * 0.8 + 0.4);                        // stronger solar from spring to autumn
  const weekend = [0, 6].includes(d.getUTCDay()) ? -12 : 0;
  const sunny = rnd() < 0.35 ? 1.6 : 1;                                // some days are sunnier
  let p = 78 + 22 * season + weekend
    + 22 * gauss(h, 8, 1.6) + 38 * gauss(h, 18.5, 2) - 18 * gauss(h, 3.5, 2.5)
    - 70 * sun * sunny * gauss(h, 13.5, 2.6)
    + (rnd() - 0.5) * 14;
  p = Math.round(p * 100) / 100;
  rows.push(`(${p},'${d.toISOString().slice(0, 19).replace('T', ' ')}','BE',NOW(),NOW())`);
  const spike = rnd() < 0.02 ? (rnd() < 0.5 ? -1 : 1) * (150 + rnd() * 250) : 0;
  const ip = Math.round((p + (rnd() - 0.5) * 60 + spike) * 100) / 100;
  imb.push(`(${ip},${Math.round((rnd() - 0.5) * 600)},0,'${d.toISOString().slice(0, 19).replace('T', ' ')}','BE',NOW(),NOW())`);
}
const out = [];
for (let i = 0; i < rows.length; i += 2000) out.push(`INSERT IGNORE INTO SpotPrices (price, datetime, biddingZone, createdAt, updatedAt) VALUES ${rows.slice(i, i + 2000).join(',')};`);
for (let i = 0; i < imb.length; i += 2000) out.push(`INSERT IGNORE INTO ImbalancePrices (imbalancePrice, systemImbalance, alpha, datetime, biddingZone, createdAt, updatedAt) VALUES ${imb.slice(i, i + 2000).join(',')};`);
process.stdout.write(out.join('\n') + '\n');
