// Ingest pipeline: bytes → stored original → Claude classification/extraction →
// typed records (contract/offer, invoice, advance, asset, receipt, bank tx) →
// derived facts (risk score, obligations, invoice verification) → notifications.
//
// Idempotent on content hash: dropping the same PDF twice files it once.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import {
  Document, Customer, Site, Supplier, Contract, Invoice, Advance, Asset, Receipt, BankTransaction, Obligation, WorksQuote, EquipmentQuote,
} from '../db/models.js';
import { extractDocument } from '../llm/extract.js';
import { scoreContractRisk } from '../domain/risk.js';
import { scoreClauses } from '../domain/clauses.js';
import { deriveObligations, DATE_KINDS } from '../domain/obligations.js';
import { syncContractObligations } from '../services/deadlines.js';
import { notify } from '../notify/index.js';
import { verifyInvoiceRecord } from '../services/verification.js';
import { toReadable } from './convert.js';
import { ems } from '../ems/client.js';

const REVIEW_CONFIDENCE = 0.6;

/**
 * @param {Buffer} buf
 * @param {object} meta { fileName, mime, source, sourcePath, customerFolder, siteFolder, customerId, siteId }
 * @returns {Promise<{document, outcome:'extracted'|'review'|'duplicate'|'failed'}>}
 */
export async function ingest(buf, meta, { extractor = extractDocument } = {}) {
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const existing = await Document.findOne({ where: { sha256 } });
  // A document that FAILED (reader down, timeout) is retried when it arrives
  // again — otherwise an outage would make every affected file un-fileable.
  if (existing && existing.status !== 'failed') return { document: existing, outcome: 'duplicate' };

  const customer = meta.customerId ? await Customer.findByPk(meta.customerId)
    : meta.customerFolder ? (await Customer.findOrCreate({ where: { folder: meta.customerFolder }, defaults: { name: meta.customerFolder } }))[0] : null;

  const storedPath = path.join(config.dataDir, 'docs', sha256.slice(0, 2), `${sha256}${path.extname(meta.fileName || '')}`);
  await fs.mkdir(path.dirname(storedPath), { recursive: true });
  await fs.writeFile(storedPath, buf);

  const fields = {
    sha256, fileName: meta.fileName, mime: meta.mime, size: buf.length, source: meta.source || 'upload',
    sourcePath: meta.sourcePath, storedPath, status: 'processing', error: null, CustomerId: customer?.id ?? existing?.CustomerId,
  };
  const doc = existing ? await existing.update(fields) : await Document.create(fields);

  let x;
  try {
    // Word → text (tables kept as rows); PDFs and images pass through unchanged.
    const input = await toReadable(buf, meta.mime, meta.fileName);
    const r = await extractor(input.buf, input.mime, { fileName: meta.fileName, customerName: customer?.name, folderPath: meta.sourcePath });
    x = r.extraction;
    if (input.notes?.length) x.warnings = [...x.warnings, ...input.notes];
    await doc.update({ model: input.converted ? `${r.model} (from ${input.converted})` : r.model, extractionLog: r.attempts || null });
  } catch (e) {
    await doc.update({ status: 'failed', error: e.message, extractionLog: e.attempts || null });
    await notify({ kind: 'review_needed', severity: 'warning', title: `Could not read ${meta.fileName}`, body: e.message, href: `/documents/${doc.id}`, customerId: customer?.id, dedupeKey: `fail:${doc.id}` });
    return { document: doc, outcome: 'failed' };
  }

  const site = await matchSite(x, customer, meta);
  const needsReview = x.confidence < REVIEW_CONFIDENCE || x.docType === 'other';
  await doc.update({
    status: needsReview ? 'review' : 'extracted', docType: x.docType, industry: x.industry, confidence: x.confidence,
    title: x.title, summary: x.summary, documentDate: x.documentDate, extraction: x, SiteId: site?.id,
  });

  const record = await persistTyped(doc, x, site);
  if (record?.duplicateOf) {
    const d = record.duplicateOf;
    await doc.update({ extraction: { ...x, warnings: [...x.warnings, `Same terms as ${d.kind} #${d.id} from ${d.supplierName}; filed as a copy, not a new ${d.kind}.`] } });
    return { document: doc, outcome: 'duplicate', record: d };
  }
  await announce(doc, x, record, customer, site, needsReview);
  return { document: doc, outcome: needsReview ? 'review' : 'extracted', record };
}

async function matchSite(x, customer, meta) {
  if (meta.siteId) return Site.findByPk(meta.siteId);
  const sites = customer ? await Site.findAll({ where: { CustomerId: customer.id } }) : await Site.findAll();
  if (meta.siteFolder) {
    const s = sites.find((s) => s.name.toLowerCase() === meta.siteFolder.toLowerCase());
    if (s) return s;
  }
  const eans = new Set([...(x.contract?.eanCodes || []), ...(x.invoice?.eanCodes || []), ...x.siteHints.filter((h) => /^54\d{16}$/.test(h))]);
  const byEan = sites.find((s) => (s.eanCodes || []).some((e) => eans.has(e)));
  if (byEan) return byEan;
  const hint = x.siteHints.join(' ').toLowerCase();
  const byName = sites.find((s) => hint.includes(s.name.toLowerCase()) || (s.address && hint.includes(s.address.toLowerCase().slice(0, 20))));
  if (byName) return byName;
  return sites.length === 1 ? sites[0] : null;
}

async function supplierFor(name) {
  if (!name) return null;
  const [s] = await Supplier.findOrCreate({ where: { name: name.trim() } });
  return s;
}

async function persistTyped(doc, x, site) {
  const base = { DocumentId: doc.id, SiteId: site?.id };
  switch (x.docType) {
    case 'contract':
    case 'offer': {
      const t = x.contract;
      if (!t) return null;
      const supplier = await supplierFor(t.supplier || x.parties.find((p) => p.role === 'supplier')?.name);
      // Same terms in a different file (the e-mailed PDF and a scan of it) is the
      // same offer: match on content, not bytes, so it is not compared against itself.
      const twins = await Contract.findAll({ where: { kind: x.docType, SiteId: site?.id ?? null, supplierName: supplier?.name ?? null } });
      const twin = twins.find((c) => termsFingerprint(c.terms || {}) === termsFingerprint(t));
      if (twin) return { duplicateOf: twin };
      const risk = scoreContractRisk({ ...t, supplier: supplier?.name });
      const c = await Contract.create({
        ...base, kind: x.docType, status: x.docType === 'offer' ? 'offered' : 'active', utility: t.utility || x.industry,
        supplierName: supplier?.name, SupplierId: supplier?.id, reference: t.reference,
        offeredAt: t.offeredAt || x.documentDate, validUntil: t.validUntil, signedAt: t.signedAt, startDate: t.startDate, endDate: t.endDate,
        autoRenewal: t.autoRenewal, noticePeriodDays: t.noticePeriodDays, terms: t,
        riskScore: risk.score, riskLevel: risk.level, riskFactors: risk.factors, clauseRisks: scoreClauses(t.clauses || []),
      });
      for (const o of deriveObligations({ ...t, id: c.id, supplier: supplier?.name })) {
        // Offers: only the expiry. Contracts: everything except the calculated dates, which
        // syncContractObligations adds (and keeps in step with renewals and settings).
        if (x.docType === 'offer' ? o.kind !== 'offer_expiry' : DATE_KINDS.includes(o.kind)) continue;
        await Obligation.create({ ...o, ContractId: c.id, SiteId: site?.id });
      }
      if (x.docType === 'contract') await syncContractObligations(c);
      return c;
    }
    case 'invoice':
    case 'credit_note': {
      const i = x.invoice;
      if (!i) return null;
      const supplier = await supplierFor(i.supplier);
      const sign = x.docType === 'credit_note' ? -1 : 1;
      // Not upsert(): on MariaDB it does not return the row id, and verification
      // needs it. A re-sent invoice (same supplier + number) updates in place.
      const number = i.number || `doc-${doc.id}`;
      const inv = (await Invoice.findOne({ where: { supplierName: supplier?.name ?? null, number } })) || Invoice.build();
      await inv.set({
        ...base, number, utility: i.utility || x.industry, supplierName: supplier?.name, SupplierId: supplier?.id,
        issuedAt: i.issuedAt, dueAt: i.dueAt, periodStart: i.periodStart, periodEnd: i.periodEnd,
        totalExclVat: i.totalExclVat == null ? null : sign * Math.abs(i.totalExclVat), vatAmount: i.vatAmount, totalInclVat: i.totalInclVat == null ? null : sign * Math.abs(i.totalInclVat),
        advancesDeducted: i.advancesDeducted, lines: i.lines,
      }).save();
      await verifyInvoiceRecord(inv).catch((e) => console.warn(`[verify] invoice ${inv.id}: ${e.message}`));
      return inv;
    }
    case 'advance_payment':
      return x.advance && Advance.create({ ...base, ...x.advance, supplierName: x.advance.supplier });
    case 'asset_nameplate':
    case 'installation_picture':
    case 'asset_guarantee':
      return x.asset && Asset.create({ ...base, ...x.asset, specs: x.asset.otherSpecs });
    case 'works_quote': {
      const w = x.works;
      if (!w) return null;
      const known = await ems.findSubcontractor({ vatNumber: w.vatNumber, name: w.subcontractor });
      return WorksQuote.create({
        ...base, subcontractor: w.subcontractor, vatNumber: w.vatNumber, emsSubcontractorId: known?.id ?? null,
        reference: w.quoteReference, quotedAt: w.quotedAt, validUntil: w.validUntil, startDate: w.startDate, durationDays: w.durationDays,
        scope: w.scope, siteAddress: w.siteAddress, lines: w.lines, totalExclVat: w.totalExclVat, vatRate: w.vatRate,
        paymentTerms: w.paymentTerms, warrantyMonths: w.warrantyMonths, clauses: w.clauses || [],
      });
    }
    case 'equipment_quote': {
      const q = x.equipment;
      if (!q) return null;
      return EquipmentQuote.create({
        ...base, kind: x.industry, supplier: q.supplier, vatNumber: q.vatNumber, reference: q.quoteReference, quotedAt: q.quotedAt,
        validUntil: q.validUntil, deliveryDate: q.deliveryDate, includesInstallation: q.includesInstallation, items: q.items,
        totalExclVat: q.totalExclVat, vatRate: q.vatRate, paymentTerms: q.paymentTerms, warrantyMonths: q.warrantyMonths, clauses: q.clauses || [],
      });
    }
    case 'receipt':
      return x.receipt && Receipt.create({ ...base, ...x.receipt });
    case 'bank_statement': {
      const b = x.bankStatement;
      if (!b) return null;
      let n = 0;
      for (const t of b.transactions) {
        await BankTransaction.findOrCreate({ where: { iban: b.iban, date: t.date, amount: t.amount, reference: t.reference || '' }, defaults: { ...t, iban: b.iban, source: 'document' } });
        n++;
      }
      return { transactions: n };
    }
    default:
      return null;
  }
}

async function announce(doc, x, record, customer, site, needsReview) {
  const where = [customer?.name, site?.name].filter(Boolean).join(' / ');
  const common = { customerId: customer?.id, emsSiteId: site?.emsSiteId, dedupeKey: `doc:${doc.id}` };
  if (needsReview) {
    return notify({ ...common, kind: 'review_needed', severity: 'warning', title: `Review needed: ${x.title}`, body: `Confidence ${Math.round(x.confidence * 100)}%. ${x.warnings.join(' ')}`, href: `/documents/${doc.id}` });
  }
  const href = { contract: `/contracts/${record?.id}`, offer: `/offers?site=${site?.id ?? ''}&utility=${x.industry}`, invoice: `/invoices/${record?.id}` }[x.docType] || `/documents/${doc.id}`;
  await notify({ ...common, kind: x.docType, title: `${labels[x.docType] || x.docType}: ${x.title}`, body: `${where ? `${where} — ` : ''}${x.summary}`, href });
  if (record?.riskLevel === 'high') {
    await notify({ ...common, dedupeKey: `risk:${record.id}`, kind: 'high_risk', severity: 'warning', title: `High-risk ${x.docType}: ${x.title} (${record.riskScore})`, body: record.riskFactors.slice(0, 3).map((f) => `• ${f.reason}`).join('\n'), href });
  }
}

const labels = {
  contract: 'New contract', offer: 'New offer', invoice: 'New invoice', credit_note: 'Credit note', advance_payment: 'Advance payment',
  bank_statement: 'Bank statement', receipt: 'Purchase document', asset_nameplate: 'Asset nameplate', installation_picture: 'Installation picture', asset_guarantee: 'Guarantee',
};

/** What makes two offers/contracts "the same": reference, dates, parties' volume and every price component. */
export function termsFingerprint(t) {
  const n = (v) => (v == null || v === '' ? null : v);
  return JSON.stringify([
    n(t.reference), n(t.offeredAt), n(t.validUntil), n(t.startDate), n(t.endDate), n(t.contractedVolumeMWh),
    (t.priceComponents || []).map((c) => [n(c.name)?.toLowerCase?.() ?? null, c.kind, c.unit, n(c.unitPrice), n(c.index), n(c.coefficient), n(c.adder), n(c.volumeShare)]),
  ]);
}
