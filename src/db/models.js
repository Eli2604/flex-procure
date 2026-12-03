// Sequelize models. Own database (procure) on its own MariaDB container, so
// this service can never take the EMS boot down with a schema change, and EMS
// `sync()` never sees these tables. Every multi-column index is named
// explicitly (MariaDB's 64-char identifier limit — same rule as EMS).

import { Sequelize, DataTypes } from 'sequelize';
import { config } from '../config.js';

export const sequelize = config.db.dialect === 'sqlite'
  ? new Sequelize({ dialect: 'sqlite', storage: `${config.dataDir}/procure.sqlite`, logging: false })
  : new Sequelize(config.db.name, config.db.user, config.db.password, {
    host: config.db.host, port: config.db.port, dialect: 'mariadb', logging: false,
    dialectOptions: { connectTimeout: 10000 }, pool: { max: 5 },
  });

const { STRING, TEXT, JSON: JSONT, DATEONLY, DATE, BOOLEAN, INTEGER, DECIMAL, FLOAT, ENUM } = DataTypes;
const id = { type: INTEGER, autoIncrement: true, primaryKey: true };
// DECIMAL comes back from mariadb as a string; money columns read as numbers.
const m =(field) => ({ type: DECIMAL(14, 2), get() { const v = this.getDataValue(field); return v == null ? null : Number(v); } });

export const Customer = sequelize.define('Customer', {
  id,
  name: { type: STRING(200), allowNull: false },
  emsCustomerId: { type: INTEGER, unique: true },
  folder: { type: STRING(300) }, // Nextcloud folder name under NEXTCLOUD_ROOT
  vatNumber: STRING(40),
});

export const Site = sequelize.define('Site', {
  id,
  name: { type: STRING(200), allowNull: false },
  emsSiteId: { type: INTEGER, unique: true },
  address: STRING(300),
  eanCodes: { type: JSONT, defaultValue: [] },
  weatherSensitivity: { type: JSONT, defaultValue: {} }, // { gas: 0.8, electricity: 0.15 }
});

export const Supplier = sequelize.define('Supplier', {
  id,
  name: { type: STRING(200), allowNull: false, unique: true },
  vatNumber: STRING(40),
  industries: { type: JSONT, defaultValue: [] },
});

export const Document = sequelize.define('Document', {
  id,
  sha256: { type: STRING(64), unique: true, allowNull: false },
  fileName: STRING(300),
  mime: STRING(100),
  size: INTEGER,
  source: { type: ENUM('nextcloud', 'upload', 'email', 'api'), defaultValue: 'nextcloud' },
  sourcePath: STRING(600),
  storedPath: STRING(600),
  status: { type: ENUM('queued', 'processing', 'extracted', 'review', 'failed'), defaultValue: 'queued' },
  docType: STRING(40),
  industry: STRING(40),
  confidence: FLOAT,
  title: STRING(300),
  summary: TEXT,
  documentDate: DATEONLY,
  extraction: JSONT,
  error: TEXT,
  model: STRING(80),
  extractionLog: JSONT, // provider attempts: [{model, ok, confidence, escalatedBecause, error}]
  reviewedBy: STRING(120),
}, { indexes: [{ name: 'doc_type_ind_idx', fields: ['docType', 'industry'] }] });

/** Contracts AND offers: same terms, different status. */
export const Contract = sequelize.define('Contract', {
  id,
  kind: { type: ENUM('offer', 'contract'), allowNull: false },
  status: { type: ENUM('offered', 'accepted', 'declined', 'expired', 'active', 'ended'), defaultValue: 'offered' },
  utility: STRING(40),
  supplierName: STRING(200),
  reference: STRING(120),
  offeredAt: DATEONLY, validUntil: DATEONLY, signedAt: DATEONLY,
  startDate: DATEONLY, endDate: DATEONLY,
  autoRenewal: BOOLEAN, noticePeriodDays: INTEGER,
  // Per-contract override of Settings → tender lead time (months before the end).
  tenderLeadMonths: INTEGER,
  terms: JSONT, // full ContractTerms extraction
  riskScore: INTEGER, riskLevel: STRING(10), riskFactors: JSONT,
  clauseRisks: JSONT, // [{ type, article, excerpt, summary, value, score, severity, why, ask }]
  // Pushed to the EMS (accepted offer / activated contract): which EMS contract it became.
  emsContractId: INTEGER, emsSyncedAt: DATE, emsSyncError: TEXT, emsSyncNotes: JSONT,
  acceptedFrom: INTEGER, // for a contract created by accepting an offer: that offer's id
}, { indexes: [{ name: 'contract_site_util_idx', fields: ['SiteId', 'utility', 'kind'] }] });

export const Invoice = sequelize.define('Invoice', {
  id,
  number: STRING(80),
  utility: STRING(40),
  supplierName: STRING(200),
  issuedAt: DATEONLY, dueAt: DATEONLY, periodStart: DATEONLY, periodEnd: DATEONLY,
  totalExclVat: m('totalExclVat'), vatAmount: m('vatAmount'), totalInclVat: m('totalInclVat'),
  advancesDeducted: m('advancesDeducted'),
  lines: JSONT,
  verification: JSONT,
  verificationStatus: { type: STRING(20), defaultValue: 'pending' },
  disputed: { type: BOOLEAN, defaultValue: false },
}, { indexes: [{ name: 'invoice_supplier_no_uq', unique: true, fields: ['supplierName', 'number'] }] });

export const Advance = sequelize.define('Advance', {
  id, utility: STRING(40), supplierName: STRING(200),
  periodStart: DATEONLY, periodEnd: DATEONLY, amount: m('amount'), frequency: STRING(20), dueAt: DATEONLY,
});

export const Asset = sequelize.define('Asset', {
  id, assetType: STRING(60), brand: STRING(120), model: STRING(120), serialNumber: STRING(120),
  ratedPowerKW: FLOAT, capacityKWh: FLOAT, installedAt: DATEONLY, warrantyEnd: DATEONLY, specs: JSONT,
}, { indexes: [{ name: 'asset_brand_serial_idx', fields: ['brand', 'serialNumber'] }] });

export const Receipt = sequelize.define('Receipt', {
  id, vendor: STRING(200), purchasedAt: DATEONLY, items: JSONT, totalInclVat: m('totalInclVat'),
});

export const BankTransaction = sequelize.define('BankTransaction', {
  id, iban: STRING(40), date: DATEONLY, counterparty: STRING(200), description: STRING(500),
  amount: m('amount'), reference: STRING(120), source: { type: ENUM('document', 'psd2'), defaultValue: 'document' },
  matchedInvoiceId: INTEGER, matchedAdvanceId: INTEGER,
}, { indexes: [{ name: 'banktx_dedupe_uq', unique: true, fields: ['iban', 'date', 'amount', 'reference'] }] });

/** Monthly budget line per site × utility. */
export const BudgetLine = sequelize.define('BudgetLine', {
  id, utility: { type: STRING(40), allowNull: false }, month: { type: STRING(7), allowNull: false },
  volume: FLOAT, price: FLOAT, source: { type: ENUM('manual', 'simulation'), defaultValue: 'manual' },
}, { indexes: [{ name: 'budget_site_util_month_uq', unique: true, fields: ['SiteId', 'utility', 'month'] }] });

export const Hedge = sequelize.define('Hedge', {
  id, utility: STRING(40), product: STRING(40), deliveryStart: DATEONLY, deliveryEnd: DATEONLY,
  volumeMWh: FLOAT, price: FLOAT, fixedAt: DATEONLY,
});

export const Obligation = sequelize.define('Obligation', {
  id, kind: STRING(30), dueDate: DATEONLY, title: STRING(300), roles: JSONT,
  done: { type: BOOLEAN, defaultValue: false }, overdueNotified: { type: BOOLEAN, defaultValue: false },
  lastReminderDays: INTEGER,
}, { indexes: [{ name: 'oblig_due_done_idx', fields: ['dueDate', 'done'] }] });

export const Dispute = sequelize.define('Dispute', {
  id, openedAt: DATEONLY, resolvedAt: DATEONLY, amount: m('amount'), outcome: STRING(40), notes: TEXT,
});

export const AppUser = sequelize.define('AppUser', {
  id,
  email: { type: STRING(200), unique: true, allowNull: false },
  name: STRING(200),
  passwordHash: STRING(200),
  roles: { type: JSONT, defaultValue: [] }, // procurement | commercial | finance | technical | admin
  channels: { type: JSONT, defaultValue: { email: true, inapp: true, ems: true } },
  docTypes: { type: JSONT, defaultValue: null }, // null = role defaults
  customerIds: { type: JSONT, defaultValue: null }, // null = all
});

/** Quote from a subcontractor for works; linked to the EMS subcontractor register when known. */
export const WorksQuote = sequelize.define('WorksQuote', {
  id,
  subcontractor: STRING(200), vatNumber: STRING(40),
  emsSubcontractorId: INTEGER, // null = firm not (yet) in the EMS register
  reference: STRING(120), quotedAt: DATEONLY, validUntil: DATEONLY, startDate: DATEONLY, durationDays: INTEGER,
  scope: TEXT, siteAddress: STRING(300), lines: JSONT,
  totalExclVat: m('totalExclVat'), vatRate: FLOAT, paymentTerms: STRING(200), warrantyMonths: INTEGER, clauses: JSONT,
  status: { type: ENUM('received', 'accepted', 'declined', 'expired'), defaultValue: 'received' },
});

/** Quote or order for equipment bought for a site (PV, CHP/WKK, batteries, heat pumps, chargers). */
export const EquipmentQuote = sequelize.define('EquipmentQuote', {
  id,
  kind: STRING(40), // solar | battery | chp | hvac | ev_charging | other — the document's industry
  supplier: STRING(200), vatNumber: STRING(40),
  reference: STRING(120), quotedAt: DATEONLY, validUntil: DATEONLY, deliveryDate: DATEONLY,
  includesInstallation: BOOLEAN, items: JSONT,
  totalExclVat: m('totalExclVat'), vatRate: FLOAT, paymentTerms: STRING(200), warrantyMonths: INTEGER, clauses: JSONT,
  status: { type: ENUM('received', 'accepted', 'declined', 'expired'), defaultValue: 'received' },
});

/** Document category configuration (Settings → Categories). */
export const DocCategory = sequelize.define('DocCategory', {
  id,
  key: { type: STRING(40), unique: true, allowNull: false },
  label: { type: STRING(80), allowNull: false },
  icon: { type: STRING(30), defaultValue: 'tag' },
  description: STRING(300),
  enabled: { type: BOOLEAN, defaultValue: true },
  builtin: { type: BOOLEAN, defaultValue: false },
  roles: { type: JSONT, defaultValue: [] },
  fields: { type: JSONT, defaultValue: [] }, // [{ key, label, description }]
});

/**
 * A Nextcloud folder to pick documents from (Settings → Document sources).
 *   mode 'customers': each subfolder is a customer; files are taken from
 *                     <sub>/Inbox and <sub>/<Site>/Inbox (the default layout).
 *   mode 'customer':  the folder itself is an inbox for ONE customer (and
 *                     optionally one site); files anywhere below it are taken.
 */
export const WatchFolder = sequelize.define('WatchFolder', {
  id,
  path: { type: STRING(500), allowNull: false, unique: true },
  label: STRING(120),
  mode: { type: ENUM('customers', 'customer'), defaultValue: 'customers' },
  enabled: { type: BOOLEAN, defaultValue: true },
  lastPolledAt: DATE,
  lastResult: JSONT,
});

/** Investment budget per site × area (works, or an equipment kind) × year: one amount, not monthly. */
export const CapexBudget = sequelize.define('CapexBudget', {
  id, area: { type: STRING(40), allowNull: false }, year: { type: INTEGER, allowNull: false },
  amount: m('amount'), note: STRING(300),
}, { indexes: [{ name: 'capex_site_area_year_uq', unique: true, fields: ['SiteId', 'area', 'year'] }] });

/** App-wide settings as key → JSON value (Settings → Deadlines & renewals, …). */
export const AppSetting = sequelize.define('AppSetting', {
  id, key: { type: STRING(80), unique: true, allowNull: false }, value: JSONT,
});

export const Notification = sequelize.define('Notification', {
  id, kind: STRING(40), title: STRING(300), body: TEXT, href: STRING(500),
  severity: { type: ENUM('info', 'warning', 'critical'), defaultValue: 'info' },
  readAt: DATE, dedupeKey: { type: STRING(190), unique: true },
});

// Associations
Customer.hasMany(Site); Site.belongsTo(Customer);
for (const M of [Document, Contract, Invoice, Advance, Asset, Receipt, BudgetLine, Hedge, Obligation]) {
  M.belongsTo(Site); Site.hasMany(M);
}
for (const M of [Document]) { M.belongsTo(Customer); Customer.hasMany(M); }
Contract.belongsTo(Supplier); Invoice.belongsTo(Supplier); Supplier.hasMany(Contract); Supplier.hasMany(Invoice);
Contract.belongsTo(Document); Invoice.belongsTo(Document); Advance.belongsTo(Document); Asset.belongsTo(Document); Receipt.belongsTo(Document);
Invoice.belongsTo(Contract); Contract.hasMany(Invoice);
Obligation.belongsTo(Contract); Contract.hasMany(Obligation);
Dispute.belongsTo(Invoice); Invoice.hasMany(Dispute); Dispute.belongsTo(Supplier);
Notification.belongsTo(AppUser); AppUser.hasMany(Notification);
Asset.belongsTo(Contract, { as: 'guarantee' });
WatchFolder.belongsTo(Customer); WatchFolder.belongsTo(Site);
WorksQuote.belongsTo(Site); WorksQuote.belongsTo(Document); Site.hasMany(WorksQuote);
EquipmentQuote.belongsTo(Site); EquipmentQuote.belongsTo(Document); Site.hasMany(EquipmentQuote);
CapexBudget.belongsTo(Site); Site.hasMany(CapexBudget);

/**
 * Additive migration: sync() creates missing TABLES but never a new column on an
 * existing one, so an upgrade that adds a field would fail every query on that
 * table ("Unknown column"). Add each model attribute the table lacks. Never
 * drops, renames or retypes — anything destructive is a deliberate migration.
 */
export async function addMissingColumns() {
  const qi = sequelize.getQueryInterface();
  const added = [];
  for (const model of Object.values(sequelize.models)) {
    const table = model.getTableName();
    const existing = await qi.describeTable(table);
    for (const [name, attr] of Object.entries(model.getAttributes())) {
      const field = attr.field || name;
      if (existing[field]) continue;
      await qi.addColumn(table, field, { type: attr.type, allowNull: attr.allowNull !== false || attr.defaultValue !== undefined, defaultValue: attr.defaultValue });
      added.push(`${table}.${field}`);
    }
  }
  if (added.length) console.log(`[db] added columns: ${added.join(', ')}`);
  return added;
}

/**
 * Only ONE role owns the schema (web): three containers running sync() at the
 * same instant race on CREATE INDEX and one of them dies on "Duplicate key".
 * The others wait until the last table the sync creates exists.
 */
export async function initDb({ owner = true, retries = 20 } = {}) {
  for (let i = 1; ; i++) {
    try {
      await sequelize.authenticate();
      if (owner) {
        await sequelize.sync();
        await addMissingColumns();
      }
      else {
        const tables = (await sequelize.getQueryInterface().showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
        if (!tables.includes('Notifications')) throw new Error('schema not created yet (web owns it)');
      }
      return;
    } catch (e) {
      if (i >= retries) throw e;
      console.warn(`[db] not ready (${e.message}); retry ${i}/${retries}`);
      await new Promise((r) => setTimeout(r, 3000 * i));
    }
  }
}
