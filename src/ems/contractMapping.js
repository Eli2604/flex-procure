// Accepted offer / signed contract → arguments for the EMS MCP tool
// `add_site_energy_contract`. Pure, so every mapping decision is tested.
//
// The EMS prices a contract as  price = (a × index + b) × (1 + VAT)  with a type:
//   fixed    a = 0, b = price
//   dynamic  follows the day-ahead price hour by hour
//   variable follows an index republished monthly (e.g. Belpex monthly)
//   tou      peak / off-peak prices
//   hybrid   dynamic with a floor and a cap
// Whatever cannot be expressed is returned in `notes` and blocks nothing silently:
// `ok: false` with a reason when the contract would be priced WRONG in the EMS.

const UTILITY = { electricity: 'electricity_ac', gas: 'gas', water: 'water', heat: 'heat' };
const PEAK = /peak|piek|dag|day|jour|hp\b|heures pleines/i;
const OFFPEAK = /off.?peak|dal|nacht|night|nuit|hc\b|heures creuses/i;

const perMWh = (v, unit) => (v == null ? null : unit === 'EUR/kWh' ? v * 1000 : v);

export function offerToEmsContract(terms = {}, { utility, supplier } = {}) {
  const notes = [];
  const u = UTILITY[utility || terms.utility];
  if (!u) return { ok: false, reason: `The EMS prices electricity, gas, water and heat; this is a ${utility || terms.utility || 'unknown'} contract.` };
  if (!terms.startDate) return { ok: false, reason: 'No start date in the contract — the EMS needs one to know when to price with it.' };
  const comps = terms.priceComponents || [];
  const energy = comps.filter((c) => c.unit === 'EUR/MWh' || c.unit === 'EUR/kWh');
  if (!energy.length) return { ok: false, reason: 'No energy price in the contract.' };

  const args = {
    supplier: String(supplier || terms.supplier || '').slice(0, 100),
    utility: u, direction: 'consumption',
    startDate: terms.startDate, endDate: terms.endDate || undefined, signedDate: terms.signedAt || undefined,
  };
  if (!args.supplier) return { ok: false, reason: 'No supplier named in the contract.' };

  const fixed = energy.filter((c) => c.kind !== 'indexed');
  const indexed = energy.filter((c) => c.kind === 'indexed');

  if (indexed.length && fixed.length) {
    // A split (part fixed, part indexed) has no EMS type; price on the larger share.
    const share = (list) => list.reduce((s, c) => s + (c.volumeShare ?? 1), 0);
    notes.push(`Part fixed, part indexed: the EMS has no split type, so it is recorded on the ${share(indexed) >= share(fixed) ? 'indexed' : 'fixed'} part only.`);
    if (share(indexed) >= share(fixed)) fixed.length = 0; else indexed.length = 0;
  }

  if (indexed.length) {
    const c = indexed[0];
    if (indexed.length > 1) notes.push(`${indexed.length} indexed components; the first (${c.name}) is used.`);
    const idx = String(c.index || '').toUpperCase();
    const monthly = /_M\b|_MA\b|MONTH|MAAND|MOIS|ENDEX|CAL|_Q\b/.test(idx);
    args.priceType = monthly ? 'variable' : 'dynamic';
    if (monthly) args.variableIndex = /BELPEX|EPEX/.test(idx) ? 'belpex_monthly' : idx.toLowerCase();
    args.indexMultiplier = c.coefficient ?? 1;
    args.indexAdderEurMwh = perMWh(c.adder ?? 0, c.unit);
    if (u === 'gas' && !/TTF|ZTP|ZEE|PEG/.test(idx)) notes.push(`Gas indexed on "${c.index}" — check the EMS contract's exchange.`);
  } else if (fixed.length >= 2) {
    const peak = fixed.find((c) => PEAK.test(c.name || '') && !OFFPEAK.test(c.name || ''));
    const off = fixed.find((c) => OFFPEAK.test(c.name || ''));
    if (peak && off) {
      args.priceType = 'tou';
      args.touPeakEurMwh = perMWh(peak.unitPrice, peak.unit);
      args.touOffpeakEurMwh = perMWh(off.unitPrice, off.unit);
    } else {
      // Several fixed lines that are not peak/off-peak (e.g. energy + green certificates): add them up.
      args.priceType = 'fixed';
      args.fixedPriceEurMwh = fixed.reduce((s, c) => s + (perMWh(c.unitPrice, c.unit) || 0), 0);
      notes.push(`Fixed price = sum of ${fixed.map((c) => c.name).join(' + ')}.`);
    }
  } else {
    args.priceType = 'fixed';
    args.fixedPriceEurMwh = perMWh(fixed[0].unitPrice, fixed[0].unit);
    if (args.fixedPriceEurMwh == null) return { ok: false, reason: `No price on "${fixed[0].name}".` };
  }

  const monthlyFees = comps.filter((c) => c.unit === 'EUR/month' && c.unitPrice != null);
  if (monthlyFees.length) args.fixedMonthlyEur = monthlyFees.reduce((s, c) => s + c.unitPrice, 0);
  const yearly = comps.filter((c) => c.unit === 'EUR/year' && c.unitPrice != null);
  if (yearly.length) args.fixedMonthlyEur = (args.fixedMonthlyEur || 0) + yearly.reduce((s, c) => s + c.unitPrice, 0) / 12;
  const skipped = comps.filter((c) => ['EUR/kVA/year', '%', 'EUR', 'EUR/m3'].includes(c.unit));
  if (skipped.length) notes.push(`Not carried into the EMS formula: ${skipped.map((c) => c.name).join(', ')}.`);
  if (terms.takeOrPay) args.settlementMode = 'take_or_pay';
  return { ok: true, args, notes };
}

/** Site fields for `create_site` when the contract's site is not in the EMS yet. */
export function siteForEms(site, customer, terms = {}) {
  return {
    name: site?.name || customer?.name || 'New site',
    customerName: customer?.name || undefined,
    customerVatNumber: customer?.vatNumber || undefined,
    address: site?.address || undefined,
    ean: (site?.eanCodes || terms.eanCodes || [])[0] || undefined,
    maxCapacity: terms.capacityKVA ?? undefined,
  };
}
