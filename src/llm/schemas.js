// One schema for classification + extraction, so a document costs one model
// call. Every type-specific block is nullable: the model fills the block that
// matches the type it chose and leaves the rest null. Field names here are the
// same ones the domain modules read, so an extraction flows straight into
// pricing/risk/invoice verification without a mapping layer.

import { z } from 'zod';

// Built-in categories: each has a typed block the domain logic reads. Admins can
// disable them or add their own (Settings → Categories); custom ones carry their
// configured fields in `customFields`.
export const DOC_TYPES = [
  'contract', 'offer', 'invoice', 'advance_payment', 'credit_note', 'bank_statement',
  'receipt', 'works_quote', 'equipment_quote', 'asset_nameplate', 'installation_picture', 'asset_guarantee', 'correspondence', 'other',
];
export const INDUSTRIES = [
  'electricity', 'gas', 'water', 'heat', 'telecom', 'insurance', 'maintenance', 'installation_works',
  'fuel', 'waste', 'ev_charging', 'solar', 'battery', 'hvac', 'chp', 'other',
];
// How the header filter groups them: what is bought as a supply, as a service, as works, or as
// equipment for a site (solar panels, a CHP/WKK unit, batteries, heat pumps, chargers).
export const INDUSTRY_GROUPS = {
  utilities: ['electricity', 'gas', 'water', 'heat', 'fuel', 'telecom'],
  services: ['insurance', 'maintenance', 'waste'],
  works: ['installation_works'],
  equipment: ['solar', 'battery', 'chp', 'hvac', 'ev_charging'],
};

// Clause taxonomy for contract review. Borrowed in spirit from CUAD (Atticus
// Project, CC BY 4.0, 41 clause types) and extended with the terms that drive
// risk in Belgian energy supply contracts (tolerance bands, indexation, price caps).
export const CLAUSE_TYPES = [
  'volume_commitment', 'volume_tolerance', 'exclusivity', 'auto_renewal', 'notice_period', 'minimum_term',
  'termination_for_convenience', 'early_termination_fee', 'unilateral_price_change', 'indexation', 'price_cap_floor',
  'liability_cap', 'uncapped_liability', 'penalty', 'payment_terms', 'security_deposit', 'change_of_control',
  'anti_assignment', 'governing_law', 'dispute_resolution', 'force_majeure', 'confidentiality', 'audit_rights',
  'most_favored_nation', 'non_compete', 'data_protection',
  // Works and equipment quotes
  'advance_payment', 'warranty', 'delivery_commitment', 'price_revision',
  'other',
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

const Clauses = z.array(z.object({
  type: z.enum(CLAUSE_TYPES),
  article: z.string().nullable().describe('Article / section number as printed, e.g. "Art. 7.2"'),
  excerpt: z.string().describe('Verbatim text of the clause, at most ~400 characters'),
  summary: z.string().describe('One plain sentence: what it obliges or allows'),
  value: z.string().nullable().describe('The key parameter if any: "±15%", "3 months", "EUR 5000", "2 years"'),
})).describe('Every clause of commercial or legal consequence, one entry each; do not merge different clauses');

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
  termMonths: z.number().nullable().describe('Initial contract term in months ("3 years" = 36), when stated'),
  renewalTermMonths: z.number().nullable().describe('Length of each tacit renewal in months'),
  noticePeriodDays: z.number().nullable().describe('Notice period when stated in days or weeks'),
  noticePeriodMonths: z.number().nullable().describe('Notice period when stated in months ("3 months before the end" = 3)'),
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
  clauses: Clauses,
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

/** Quote from a subcontractor for works (installation, maintenance, civil works). */
const Works = z.object({
  subcontractor: z.string().nullable(),
  vatNumber: z.string().nullable(),
  quoteReference: z.string().nullable(),
  quotedAt: date,
  validUntil: date,
  scope: z.string().nullable().describe('What is offered, one or two sentences'),
  siteAddress: z.string().nullable(),
  startDate: date,
  durationDays: z.number().nullable(),
  lines: z.array(z.object({ description: z.string(), quantity: z.number().nullable(), unit: z.string().nullable(), unitPrice: z.number().nullable(), amount: z.number().nullable() })),
  totalExclVat: money,
  vatRate: z.number().nullable(),
  paymentTerms: z.string().nullable(),
  warrantyMonths: z.number().nullable(),
  clauses: Clauses,
});

/** Quote or order for equipment bought for a site: PV panels, inverters, a CHP (WKK) unit, batteries, heat pumps, chargers. */
const Equipment = z.object({
  supplier: z.string().nullable(),
  vatNumber: z.string().nullable(),
  quoteReference: z.string().nullable(),
  quotedAt: date,
  validUntil: date,
  deliveryDate: date,
  includesInstallation: z.boolean().nullable().describe('true when placing/commissioning is part of the price'),
  items: z.array(z.object({
    description: z.string(), brand: z.string().nullable(), model: z.string().nullable(),
    quantity: z.number().nullable(), unit: z.string().nullable(), unitPrice: z.number().nullable(), amount: z.number().nullable(),
    ratedKw: z.number().nullable().describe('Rated power per unit in kW (kWp for PV, kWe for CHP)'),
    capacityKwh: z.number().nullable().describe('Storage capacity per unit in kWh (batteries)'),
  })),
  totalExclVat: money,
  vatRate: z.number().nullable(),
  paymentTerms: z.string().nullable(),
  warrantyMonths: z.number().nullable(),
  clauses: Clauses,
});

/**
 * Build the extraction schema for a set of enabled category keys. Built-in
 * categories keep their typed blocks; any key becomes a valid docType.
 */
export function buildExtractionSchema(typeKeys = DOC_TYPES) {
  const keys = [...new Set([...typeKeys, 'other'])];
  return z.object({
    docType: z.enum(keys),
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
  works: Works.nullable().describe('Filled for works_quote'),
    equipment: Equipment.nullable().describe('Filled for equipment_quote'),
  customFields: z.array(z.object({ key: z.string(), value: z.string().nullable() }))
    .describe('The extra fields configured for the chosen category (listed in the instructions), one entry per field key'),
  warnings: z.array(z.string()).describe('Anything unreadable, ambiguous or contradictory'),
  });
}

export const DocumentExtraction = buildExtractionSchema(DOC_TYPES);
