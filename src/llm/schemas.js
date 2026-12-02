// One schema for classification + extraction, so a document costs one model
// call. Every type-specific block is nullable: the model fills the block that
// matches the type it chose and leaves the rest null. Field names here are the
// same ones the domain modules read, so an extraction flows straight into
// pricing/risk/invoice verification without a mapping layer.

import { z } from 'zod';

export const DOC_TYPES = [
  'contract', 'offer', 'invoice', 'advance_payment', 'credit_note', 'bank_statement',
  'receipt', 'asset_nameplate', 'installation_picture', 'asset_guarantee', 'correspondence', 'other',
];
export const INDUSTRIES = [
  'electricity', 'gas', 'water', 'heat', 'telecom', 'insurance', 'maintenance',
  'fuel', 'waste', 'ev_charging', 'solar', 'battery', 'hvac', 'other',
];

const money = z.number().nullable();
const date = z.string().nullable().describe('ISO date YYYY-MM-DD, or null if absent');

const Party = z.object({
  name: z.string(),
  role: z.enum(['supplier', 'customer', 'broker', 'installer', 'insurer', 'other']),
  vatNumber: z.string().nullable(),
  address: z.string().nullable(),
});

export const PriceComponent = z.object({
  name: z.string().describe('As written on the document, e.g. "Energy peak", "Fixed fee", "Green certificates"'),
  kind: z.enum(['fixed', 'indexed', 'fee', 'tax', 'network']),
  unit: z.enum(['EUR/MWh', 'EUR/kWh', 'EUR/month', 'EUR/year', 'EUR/kVA/year', 'EUR/m3', 'EUR', '%']),
  unitPrice: z.number().nullable().describe('Fixed price in the given unit; null for indexed'),
  index: z.string().nullable().describe('For indexed: EPEX_DA, BELPEX, TTF_DA, TTF_MA, ZTP_DA, ZTP_MA, ENDEX_CAL, ENDEX_Q, ENDEX_M, or the literal index name'),
  coefficient: z.number().nullable().describe('Multiplier on the index (e.g. 1.0 or 0.1 when index is in EUR/MWh and price in c€/kWh)'),
  adder: z.number().nullable().describe('Constant added to coefficient*index, same unit as `unit`'),
  volumeShare: z.number().nullable().describe('0..1 share of volume priced by this component, if split'),
  formula: z.string().nullable().describe('The formula verbatim'),
});

const ContractTerms = z.object({
  reference: z.string().nullable(),
  utility: z.enum(INDUSTRIES).nullable(),
  supplier: z.string().nullable(),
  offeredAt: date,
  validUntil: date.describe('Offer validity / acceptance deadline'),
  signedAt: date,
  startDate: date,
  endDate: date,
  autoRenewal: z.boolean().nullable(),
  renewalTermMonths: z.number().nullable(),
  noticePeriodDays: z.number().nullable(),
  earlyTerminationFee: z.string().nullable(),
  unilateralPriceChange: z.boolean().nullable(),
  takeOrPay: z.boolean().nullable(),
  contractedVolumeMWh: z.number().nullable(),
  contractedVolumeM3: z.number().nullable(),
  volumeTolerancePct: z.number().nullable(),
  capacityKVA: z.number().nullable(),
  eanCodes: z.array(z.string()).describe('EAN / connection point codes (54…)'),
  priceComponents: z.array(PriceComponent),
  hedges: z.array(z.object({ product: z.string(), volumeMWh: z.number().nullable(), price: z.number().nullable(), fixedAt: date })),
  priceFixWindows: z.array(z.object({ product: z.string().nullable(), deadline: date })),
  paymentTermsDays: z.number().nullable(),
  advanceAmount: money,
  advanceFrequency: z.enum(['monthly', 'bimonthly', 'quarterly', 'yearly']).nullable(),
  slaTerms: z.string().nullable(),
  keyTerms: z.array(z.string()).describe('Other notable T&Cs in one line each'),
  otherObligations: z.array(z.object({ description: z.string(), dueDate: date })),
});

const InvoiceLine = z.object({
  description: z.string(),
  category: z.enum(['energy', 'network', 'taxes', 'fees', 'vat', 'advance_settlement', 'discount', 'other']),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  unitPrice: z.number().nullable(),
  amount: z.number().nullable().describe('Line amount excl. VAT, EUR'),
  vatRate: z.number().nullable(),
});

const Invoice = z.object({
  number: z.string().nullable(),
  supplier: z.string().nullable(),
  utility: z.enum(INDUSTRIES).nullable(),
  issuedAt: date,
  dueAt: date,
  periodStart: date,
  periodEnd: date,
  eanCodes: z.array(z.string()),
  meterReadings: z.array(z.object({ meter: z.string().nullable(), from: z.number().nullable(), to: z.number().nullable(), unit: z.string().nullable() })),
  lines: z.array(InvoiceLine),
  totalExclVat: money,
  vatAmount: money,
  totalInclVat: money,
  advancesDeducted: money,
  isSettlement: z.boolean().nullable(),
});

const Advance = z.object({
  supplier: z.string().nullable(),
  utility: z.enum(INDUSTRIES).nullable(),
  periodStart: date,
  periodEnd: date,
  amount: money,
  frequency: z.enum(['monthly', 'bimonthly', 'quarterly', 'yearly']).nullable(),
  dueAt: date,
});

const Receipt = z.object({
  vendor: z.string().nullable(),
  purchasedAt: date,
  items: z.array(z.object({ description: z.string(), quantity: z.number().nullable(), unitPrice: z.number().nullable(), amount: z.number().nullable(), sku: z.string().nullable() })),
  totalInclVat: money,
  vatAmount: money,
});

const BankStatement = z.object({
  bank: z.string().nullable(),
  iban: z.string().nullable(),
  periodStart: date,
  periodEnd: date,
  transactions: z.array(z.object({ date, counterparty: z.string().nullable(), description: z.string().nullable(), amount: z.number(), reference: z.string().nullable() })),
});

const Asset = z.object({
  assetType: z.string().nullable().describe('inverter, battery, heat pump, charger, meter, boiler, …'),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  ratedPowerKW: z.number().nullable(),
  capacityKWh: z.number().nullable(),
  manufacturedAt: date,
  installedAt: date,
  warrantyEnd: date,
  warrantyTerms: z.string().nullable(),
  otherSpecs: z.array(z.object({ key: z.string(), value: z.string() })),
});

export const DocumentExtraction = z.object({
  docType: z.enum(DOC_TYPES),
  industry: z.enum(INDUSTRIES),
  confidence: z.number().describe('0..1, your confidence in docType and industry'),
  language: z.string().nullable(),
  title: z.string().describe('Short human title, e.g. "Engie electricity offer 2027-2029"'),
  summary: z.string().describe('Two sentences for a procurement manager'),
  parties: z.array(Party),
  documentDate: date,
  siteHints: z.array(z.string()).describe('Addresses, EANs or site names that identify which site this concerns'),
  contract: ContractTerms.nullable().describe('Filled for contract and offer'),
  invoice: Invoice.nullable().describe('Filled for invoice and credit_note'),
  advance: Advance.nullable().describe('Filled for advance_payment'),
  receipt: Receipt.nullable().describe('Filled for receipt / purchase document'),
  bankStatement: BankStatement.nullable(),
  asset: Asset.nullable().describe('Filled for asset_nameplate, installation_picture, asset_guarantee'),
  warnings: z.array(z.string()).describe('Anything unreadable, ambiguous or contradictory'),
});
