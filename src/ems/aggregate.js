// Pure functions over EMS rows, so the arithmetic is unit-tested without a database.

/** Month rows (site_period_costs) → energy over an exact interval, pro-rated by days. */
export function periodEnergy(rows, from, to) {
  const a = Date.parse(from);
  const b = Date.parse(to) + 864e5; // inclusive end date
  let imp = 0; let inj = 0; let covered = 0;
  for (const r of rows) {
    const ms = Date.parse(String(r.periodStart).slice(0, 10));
    const d = new Date(ms);
    const me = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const overlap = Math.max(0, Math.min(b, me) - Math.max(a, ms));
    if (!overlap) continue;
    const share = overlap / (me - ms);
    imp += Number(r.importKwh || 0) * share;
    inj += Number(r.injectionKwh || 0) * share;
    covered += overlap;
  }
  return { electricityMWh: imp / 1000, injectionMWh: inj / 1000, gasMWh: null, coverage: Math.min(1, covered / (b - a)) };
}

export function monthlyRows(rows) {
  return rows.map((r) => ({
    month: String(r.periodStart).slice(0, 7),
    utility: 'electricity',
    volume: r.importKwh != null ? Number(r.importKwh) / 1000 : null,
    unit: 'MWh',
    injectionMWh: r.injectionKwh != null ? Number(r.injectionKwh) / 1000 : null,
    costEur: r.costEur != null ? Number(r.costEur) : null,
    unitCostEur: r.unitCostEurKwh != null ? Number(r.unitCostEurKwh) * 1000 : null, // €/MWh
    source: `ems:${r.contractSource || 'period-cost'}`,
  }));
}

/** Spot prices + forward settlements → market snapshot. */
/** The front calendar-year baseload forward as a series: [{ date, value }], from raw rows. */
export function forwardSeries(rows) {
  const by = {};
  for (const r of rows) if (/CAL-\d{2}/i.test(r.productName) && /BL|BASE/i.test(r.productName)) (by[r.productName] ??= []).push(r);
  const product = Object.keys(by).sort((a, b) => (a.match(/CAL-(\d{2})/i)[1]).localeCompare(b.match(/CAL-(\d{2})/i)[1]))[0];
  if (!product) return null;
  const pts = by[product].map((r) => ({ date: String(r.tradeDate).slice(0, 10), value: Number(r.settlement ?? r.last) })).filter((p) => Number.isFinite(p.value)).sort((a, b) => a.date.localeCompare(b.date));
  // One point per week (the last trade of that week), enough for a 7-month line.
  const byWeek = new Map();
  for (const p of pts) byWeek.set(Math.floor(Date.parse(p.date) / 6048e5), p);
  return { product: `Cal-${product.match(/CAL-(\d{2})/i)[1]}`, points: [...byWeek.values()] };
}

export function marketSnapshot(spot, forwards) {
  const prices = spot.map((s) => Number(s.price)).filter(Number.isFinite);
  const avg = prices.length ? prices.reduce((x, y) => x + y, 0) / prices.length : null;
  const byDay = {};
  for (const s of spot) (byDay[new Date(s.datetime).toISOString().slice(0, 10)] ??= []).push(Number(s.price));
  const daily = Object.keys(byDay).sort().map((k) => byDay[k].reduce((x, y) => x + y, 0) / byDay[k].length);
  const rets = daily.slice(1).map((v, i) => (daily[i] > 0 && v > 0 ? Math.log(v / daily[i]) : null)).filter((x) => x != null);
  const mean = rets.reduce((x, y) => x + y, 0) / (rets.length || 1);
  const dailyVolatility = rets.length > 5 ? Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1)) : null;
  const volatility = dailyVolatility == null ? null : dailyVolatility * Math.sqrt(365);

  const byProduct = {};
  for (const r of forwards) if (/CAL-\d{2}/i.test(r.productName) && /BL|BASE/i.test(r.productName)) (byProduct[r.productName] ??= []).push(r);
  const curve = Object.entries(byProduct).map(([product, rs]) => {
    rs.sort((x, y) => String(x.tradeDate).localeCompare(String(y.tradeDate)));
    const px = (r) => Number(r.settlement ?? r.last);
    return { product, price: px(rs.at(-1)), tradeDate: String(rs.at(-1).tradeDate).slice(0, 10), first: px(rs[0]) };
  }).filter((p) => Number.isFinite(p.price)).sort((x, y) => x.product.localeCompare(y.product));
  const trend30dPct = curve[0] && curve[0].first > 0 ? ((curve[0].price - curve[0].first) / curve[0].first) * 100 : null;

  return {
    indices: { EPEX_DA: avg, BELPEX: avg, ...(curve[0] ? { ENDEX_CAL: curve[0].price } : {}) },
    forwardCurve: curve.map(({ product, price, tradeDate }) => ({ product, price, tradeDate })),
    volatility, dailyVolatility, trend30dPct, samples: prices.length,
  };
}

const FLEX = /battery|bess|ev|charger|chargepoint|heatpump|heat_pump|boiler/i;
export function siteProfile(costRows, assets) {
  const annualMWh = costRows.length ? (costRows.reduce((s, r) => s + Number(r.importKwh || 0), 0) / 1000) * (12 / costRows.length) : null;
  const controllable = assets.filter((a) => a.type !== 'Grid');
  const flex = controllable.filter((a) => a.controllable || FLEX.test(String(a.type || '')));
  return {
    annualMWh,
    flexibleSharePct: controllable.length ? Math.round((100 * flex.length) / controllable.length) : null,
    assets: controllable.map((a) => ({ id: a.id, type: a.type, name: a.name })),
    plannedInvestments: [],
  };
}
