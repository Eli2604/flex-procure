// Price-formula evaluation shared by offer comparison, invoice verification and
// budgeting. Every extracted price is a list of COMPONENTS rather than one number,
// because Belgian energy contracts almost never are one number: a commodity part
// (fixed, or indexed on EPEX/TTF/ZTP/Endex), a supplier fee, and per-month or
// per-kVA charges. Collapsing them at extraction time would make two offers with
// different structures look comparable when they are not.

/** Units a component can be priced in. Everything is normalised to EUR. */
export const UNITS = Object.freeze({
  EUR_PER_MWH: 'EUR/MWh',
  EUR_PER_KWH: 'EUR/kWh',
  EUR_PER_MONTH: 'EUR/month',
  EUR_PER_YEAR: 'EUR/year',
  EUR_PER_KVA_YEAR: 'EUR/kVA/year',
  EUR_PER_M3: 'EUR/m3',
  EUR_FLAT: 'EUR',
  PERCENT: '%',
});

/**
 * Resolve the EUR/MWh-equivalent price of one energy component.
 *   fixed:    unitPrice
 *   indexed:  coefficient * index + adder   (index looked up in ctx.indices)
 * Returns null when an index the formula depends on is missing, so a caller can
 * say "cannot price" instead of silently treating a missing index as zero.
 */
export function energyPricePerMWh(component, indices = {}) {
  const toMWh = (v, unit) => (unit === UNITS.EUR_PER_KWH ? v * 1000 : v);
  if (component.kind === 'indexed') {
    const idx = indices[component.index];
    if (idx == null || Number.isNaN(Number(idx))) return null;
    const coef = component.coefficient ?? 1;
    const adder = toMWh(component.adder ?? 0, component.unit);
    return coef * Number(idx) + adder;
  }
  if (component.unitPrice == null) return null;
  return toMWh(Number(component.unitPrice), component.unit);
}

/**
 * Cost of a priced component list over a period.
 * ctx: { volumeMWh, months, capacityKVA, indices, volumeM3 }
 * Returns { total, perMWh, lines: [{name, amount}], unpriced: [names] }.
 */
export function costOf(components = [], ctx = {}) {
  const { volumeMWh = 0, months = 12, capacityKVA = 0, indices = {}, volumeM3 = 0 } = ctx;
  const lines = [];
  const unpriced = [];
  let subtotal = 0;
  const percentages = [];

  for (const c of components) {
    let amount = null;
    switch (c.unit) {
      case UNITS.EUR_PER_MWH:
      case UNITS.EUR_PER_KWH: {
        const p = energyPricePerMWh(c, indices);
        amount = p == null ? null : p * volumeMWh * (c.volumeShare ?? 1);
        break;
      }
      case UNITS.EUR_PER_M3:
        amount = c.unitPrice == null ? null : c.unitPrice * volumeM3;
        break;
      case UNITS.EUR_PER_MONTH:
        amount = c.unitPrice == null ? null : c.unitPrice * months;
        break;
      case UNITS.EUR_PER_YEAR:
        amount = c.unitPrice == null ? null : (c.unitPrice * months) / 12;
        break;
      case UNITS.EUR_PER_KVA_YEAR:
        amount = c.unitPrice == null ? null : (c.unitPrice * capacityKVA * months) / 12;
        break;
      case UNITS.EUR_FLAT:
        amount = c.unitPrice ?? null;
        break;
      case UNITS.PERCENT:
        // Applied after the sum (e.g. a 2% "balancing" surcharge on the energy part).
        percentages.push(c);
        continue;
      default:
        amount = null;
    }
    if (amount == null) unpriced.push(c.name || c.index || 'component');
    else {
      lines.push({ name: c.name, amount: round2(amount) });
      subtotal += amount;
    }
  }
  for (const p of percentages) {
    const amount = (subtotal * Number(p.unitPrice || 0)) / 100;
    lines.push({ name: p.name, amount: round2(amount) });
    subtotal += amount;
  }
  return {
    total: round2(subtotal),
    perMWh: volumeMWh > 0 ? round2(subtotal / volumeMWh) : null,
    lines,
    unpriced,
  };
}

/** Share of the commodity volume exposed to an index (0..1). */
export function indexedShare(components = []) {
  const energy = components.filter((c) => c.unit === UNITS.EUR_PER_MWH || c.unit === UNITS.EUR_PER_KWH);
  if (!energy.length) return 0;
  const total = energy.reduce((s, c) => s + (c.volumeShare ?? 1), 0) || 1;
  const idx = energy.filter((c) => c.kind === 'indexed').reduce((s, c) => s + (c.volumeShare ?? 1), 0);
  return Math.min(1, idx / total);
}

export function monthsBetween(start, end) {
  const a = new Date(start);
  const b = new Date(end);
  if (Number.isNaN(+a) || Number.isNaN(+b) || b <= a) return 0;
  return Math.round(((b - a) / (1000 * 60 * 60 * 24 * 365.25)) * 12 * 10) / 10;
}

export const round2 = (x) => Math.round(x * 100) / 100;
