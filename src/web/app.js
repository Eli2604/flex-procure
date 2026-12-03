import { scopeFromQuery, scopeWhere } from '../services/scope.js';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Op } from 'sequelize';
import {
  sequelize, Document, Contract, Invoice, Site, Customer, BudgetLine, Hedge, Obligation, AppUser, Notification, Dispute, Asset, Supplier,
  DocCategory, WatchFolder, WorksQuote, EquipmentQuote,
} from '../db/models.js';
import { authenticate, requireUser, requireRole, setSession, clearSession, checkPassword, hashPassword } from './auth.js';
import * as insights from '../services/insights.js';
import { verifyInvoiceRecord } from '../services/verification.js';
import { acceptOffer, pushToEms } from '../services/activation.js';
import { ingest } from '../ingest/pipeline.js';
import { mimeFor, browse as browseNextcloud } from '../ingest/nextcloud.js';
import { getCategories, invalidateCategories, slugify, ICONS as CAT_ICONS } from '../catalog/categories.js';
import { ROLES, ROUTING } from '../notify/index.js';
import { status as jobStatus, pollNextcloud, syncSites } from '../jobs/worker.js';
import { config } from '../config.js';
import { emsStatus } from '../ems/client.js';
import { contractDates } from '../domain/obligations.js';
import { deadlineSettings, saveDeadlineSettings } from '../services/settings.js';
import { syncContractObligations, syncAllObligations } from '../services/deadlines.js';
import * as quotes from '../services/quotes.js';
import { adviceFor } from '../services/advice.js';
import { offersOverview } from '../services/offersView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const q = (req, k, d) => (req.query[k] === undefined || req.query[k] === '' ? d : req.query[k]);
const int = (v) => (v == null || v === '' ? undefined : Number(v));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const r = express.Router();

  r.get('/health', wrap(async (_req, res) => {
    let db = 'ok';
    try { await sequelize.authenticate(); } catch (e) { db = e.message; }
    // EMS link is reported, not required: the service works unlinked (results "unverified").
    res.status(db === 'ok' ? 200 : 503).json({ ok: db === 'ok', db, ems: emsStatus(), llm: config.llm.provider, jobs: jobStatus });
  }));

  r.use(express.json({ limit: '2mb' }));
  r.use(wrap(authenticate));

  // ── auth ──
  r.post('/api/login', wrap(async (req, res) => {
    const u = await AppUser.findOne({ where: { email: String(req.body.email || '').toLowerCase() } });
    if (!u || !checkPassword(String(req.body.password || ''), u.passwordHash)) return res.status(401).json({ error: 'invalid credentials' });
    setSession(res, u.id);
    res.json({ ok: true });
  }));
  r.post('/api/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });
  r.get('/api/me', requireUser, (req, res) => res.json({ ...req.user, passwordHash: undefined, roles: req.user.roles, allRoles: ROLES, routing: ROUTING }));

  r.use('/api', requireUser);

  // ── dashboard / documents ──
  // Every list below takes the left-panel scope: ?site= | ?customer=, and ?utility=.
  const scopeOf = (req) => scopeFromQuery((k) => q(req, k));
  r.get('/api/dashboard', wrap(async (req, res) => res.json(await insights.dashboard(scopeOf(req)))));
  r.get('/api/documents', wrap(async (req, res) => res.json(await insights.searchDocuments({
    q: q(req, 'q'), docType: q(req, 'type'), industry: q(req, 'industry'), ...scopeOf(req), limit: Math.min(200, int(q(req, 'limit')) || 50),
  }))));
  r.get('/api/documents/counts', wrap(async (req, res) => {
    const where = await scopeWhere(scopeOf(req), { utilityField: 'industry', customerField: 'CustomerId' });
    const rows = await Document.findAll({ where, attributes: ['docType', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['docType'], raw: true });
    res.json(Object.fromEntries(rows.map((r) => [r.docType || 'unclassified', Number(r.n)])));
  }));
  // Which utilities the current customer/site has (documents per utility), for the header filter.
  r.get('/api/scope/utilities', wrap(async (req, res) => {
    const where = await scopeWhere({ ...scopeOf(req), utility: null }, { utilityField: null, customerField: 'CustomerId' });
    const rows = await Document.findAll({ where, attributes: ['industry', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['industry'], raw: true });
    res.json(Object.fromEntries(rows.filter((r) => r.industry).map((r) => [r.industry, Number(r.n)])));
  }));
  r.get('/api/documents/:id', wrap(async (req, res) => {
    const d = await Document.findByPk(req.params.id, { include: [Customer, Site] });
    return d ? res.json(d) : res.status(404).end();
  }));
  r.get('/api/documents/:id/file', wrap(async (req, res) => {
    const d = await Document.findByPk(req.params.id);
    if (!d) return res.status(404).end();
    res.type(d.mime || 'application/octet-stream').setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.fileName)}"`);
    res.send(await fs.readFile(d.storedPath));
  }));
  // Manual upload (same pipeline as the folder drop): raw body, file name in a header.
  r.post('/api/documents', express.raw({ type: '*/*', limit: '30mb' }), wrap(async (req, res) => {
    const fileName = decodeURIComponent(req.get('x-file-name') || 'upload.pdf');
    const out = await ingest(req.body, {
      fileName, mime: mimeFor(fileName, req.get('content-type')), source: 'upload',
      customerId: int(req.get('x-customer-id')), siteId: int(req.get('x-site-id')),
    });
    res.status(out.outcome === 'duplicate' ? 200 : 201).json({
      id: out.document.id, outcome: out.outcome, docType: out.document.docType,
      error: out.outcome === 'failed' ? out.document.error : undefined,
    });
  }));
  // Reviewer correction: reassign type/site, mark reviewed.
  r.patch('/api/documents/:id', requireRole('admin', 'procurement', 'finance'), wrap(async (req, res) => {
    const d = await Document.findByPk(req.params.id);
    if (!d) return res.status(404).end();
    const { docType, industry, SiteId, CustomerId } = req.body;
    await d.update({ docType, industry, SiteId, CustomerId, status: 'extracted', reviewedBy: req.user.email });
    res.json(d);
  }));

  // ── offers / contracts ──
  r.get('/api/offers/compare', wrap(async (req, res) => res.json(await insights.offerComparison({
    siteId: int(q(req, 'site')), utility: q(req, 'utility', 'electricity'), periodStart: q(req, 'from'), periodEnd: q(req, 'to'),
    includeSuperseded: req.query.superseded === '1',
    weights: req.query.wPrice ? { price: +req.query.wPrice, risk: +req.query.wRisk, service: +req.query.wService } : undefined,
  }))));
  r.get('/api/contracts', wrap(async (req, res) => res.json(await Contract.findAll({
    where: { ...(q(req, 'kind') ? { kind: q(req, 'kind') } : {}), ...(q(req, 'site') ? { SiteId: int(q(req, 'site')) } : {}) },
    include: [Site], order: [['endDate', 'ASC']],
  }))));
  r.get('/api/contracts/:id', wrap(async (req, res) => {
    const c = await Contract.findByPk(req.params.id, { include: [Site, Document, Obligation, Invoice] });
    if (!c) return res.status(404).end();
    // The dates that matter now (end, notice, tender start), with how each was found.
    const p = c.get({ plain: true });
    const dates = contractDates({ ...(p.terms || {}), ...p }, new Date(), await deadlineSettings());
    res.json({ ...p, dates });
  }));
  r.patch('/api/contracts/:id', requireRole('procurement'), wrap(async (req, res) => {
    const c = await Contract.findByPk(req.params.id);
    if (!c) return res.status(404).end();
    const { status, kind, SiteId } = req.body;
    await c.update({ status, kind, SiteId });
    // Per-contract tender lead time (months before the end); null = the Settings default.
    if ('tenderLeadMonths' in req.body) {
      const v = req.body.tenderLeadMonths;
      const n = v === null || v === '' ? null : Number(v);
      if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 36)) return res.status(400).json({ error: 'tender lead time: whole months from 0 to 36' });
      await c.update({ tenderLeadMonths: n });
      if (c.kind === 'contract') await syncContractObligations(c);
    }
    res.json(c);
  }));

  // Accept an offer as the new contract (and send it to the EMS); (re)send a contract.
  r.post('/api/contracts/:id/accept', requireRole('procurement'), wrap(async (req, res) => {
    const out = await acceptOffer(Number(req.params.id), { by: req.user.email });
    res.status(out.ok ? 200 : out.status || 400).json(out);
  }));
  r.post('/api/contracts/:id/push-to-ems', requireRole('procurement'), wrap(async (req, res) => {
    const out = await pushToEms(Number(req.params.id), { by: req.user.email });
    res.status(out.ok ? 200 : 400).json(out);
  }));

  // ── advice per page: offers, contract (one offer/contract), budget, invoices, renewals, suppliers ──
  r.get('/api/advice/:topic', wrap(async (req, res) => {
    const items = await adviceFor(req.params.topic, { ...scopeOf(req), id: int(q(req, 'id')), year: int(q(req, 'year')) || null });
    return items ? res.json(items) : res.status(404).end();
  }));

  // Offers page: Vendors · Price evolution · Price vs risk (supply offers and works/equipment quotes)
  r.get('/api/offers/overview', wrap(async (req, res) => {
    const siteId = int(q(req, 'site'));
    if (!siteId) return res.status(400).json({ error: 'choose a site' });
    const w = ['wPrice', 'wRisk', 'wService'].map((k) => Number(q(req, k)));
    const weights = w[0] > 0 ? { price: w[0], risk: w[1] > 0 ? w[1] : 0, service: w[2] > 0 ? w[2] : 0 } : undefined;
    res.json(await offersOverview({ siteId, utility: q(req, 'utility') || 'electricity', weights }));
  }));

  // ── works & equipment quotes, investment budget ──
  r.get('/api/quotes/compare', wrap(async (req, res) => {
    const area = q(req, 'utility');
    if (!quotes.isCapexArea(area)) return res.status(400).json({ error: 'utility must be works or an equipment kind' });
    res.json(await quotes.quoteComparison({ siteId: int(q(req, 'site')), area, year: int(q(req, 'year')) || null,
      weights: q(req, 'wPrice') ? { price: Number(q(req, 'wPrice')), risk: Number(q(req, 'wRisk') || 1 - Number(q(req, 'wPrice'))) } : undefined }));
  }));
  r.get('/api/quotes/by-document/:id', wrap(async (req, res) => { const x = await quotes.quoteForDocument(int(req.params.id)); return x ? res.json(x) : res.status(404).end(); }));
  r.post('/api/quotes/:type/:id/:action', requireRole('procurement'), wrap(async (req, res) => {
    const status = { accept: 'accepted', decline: 'declined', reopen: 'received' }[req.params.action];
    if (!status || !['works', 'equipment'].includes(req.params.type)) return res.status(400).end();
    const x = await quotes.setQuoteStatus(req.params.type, int(req.params.id), status);
    return x ? res.json(x) : res.status(404).end();
  }));
  r.get('/api/capex', wrap(async (req, res) => {
    const area = q(req, 'utility');
    if (!quotes.isCapexArea(area)) return res.status(400).json({ error: 'utility must be works or an equipment kind' });
    res.json(await quotes.capexBudget({ siteId: int(q(req, 'site')), area, year: int(q(req, 'year')) || null }));
  }));
  r.put('/api/capex', requireRole('finance', 'procurement'), wrap(async (req, res) => {
    const { siteId, area, year, amount, note } = req.body || {};
    if (!quotes.isCapexArea(area) || !int(siteId) || !int(year) || !(Number(amount) >= 0)) return res.status(400).json({ error: 'site, area, year and a non-negative amount are required' });
    res.json(await quotes.setCapexBudget({ siteId: int(siteId), area, year: int(year), amount: Number(amount), note }));
  }));

  // ── budget ──
  r.get('/api/budget', wrap(async (req, res) => res.json(await insights.budget({
    siteId: int(q(req, 'site')), utility: q(req, 'utility', 'electricity'), year: int(q(req, 'year')) || new Date().getUTCFullYear(),
  }))));
  r.put('/api/budget', requireRole('finance', 'procurement'), wrap(async (req, res) => {
    const { siteId, utility, lines } = req.body; // lines: [{month, volume, price, source}]
    for (const l of lines || []) {
      await BudgetLine.upsert({ SiteId: siteId, utility, month: l.month, volume: l.volume, price: l.price, source: l.source || 'manual' });
    }
    res.json({ ok: true, count: (lines || []).length });
  }));
  r.post('/api/hedges', requireRole('procurement'), wrap(async (req, res) => res.status(201).json(await Hedge.create({ ...req.body, SiteId: req.body.siteId }))));

  // ── invoices ──
  r.get('/api/invoices/counts', wrap(async (req, res) => {
    const rows = await Invoice.findAll({ where: await scopeWhere(scopeOf(req)), attributes: ['verificationStatus', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['verificationStatus'], raw: true });
    res.json(Object.fromEntries(rows.map((r) => [r.verificationStatus || 'pending', Number(r.n)])));
  }));
  r.get('/api/invoices', wrap(async (req, res) => res.json(await Invoice.findAll({
    where: { ...(q(req, 'status') ? { verificationStatus: q(req, 'status') } : {}), ...(await scopeWhere(scopeOf(req))) },
    include: [Site], order: [['periodEnd', 'DESC']], limit: 200,
  }))));
  r.get('/api/invoices/:id', wrap(async (req, res) => {
    const i = await Invoice.findByPk(req.params.id, { include: [Site, Contract, Document, Dispute] });
    return i ? res.json(i) : res.status(404).end();
  }));
  r.post('/api/invoices/:id/verify', wrap(async (req, res) => {
    const i = await Invoice.findByPk(req.params.id);
    return i ? res.json(await verifyInvoiceRecord(i)) : res.status(404).end();
  }));
  r.post('/api/invoices/:id/dispute', requireRole('finance', 'procurement'), wrap(async (req, res) => {
    const i = await Invoice.findByPk(req.params.id);
    if (!i) return res.status(404).end();
    await i.update({ disputed: true });
    res.status(201).json(await Dispute.create({ InvoiceId: i.id, SupplierId: i.SupplierId, openedAt: new Date(), amount: i.verification?.impact, notes: req.body.notes }));
  }));

  // ── renewals / obligations / suppliers / recommendations / assets ──
  r.get('/api/renewals', wrap(async (req, res) => res.json(await insights.renewals({ horizonDays: int(q(req, 'days')) || null, ...scopeOf(req) }))));
  r.get('/api/obligations', wrap(async (req, res) => res.json(await insights.upcomingObligations(int(q(req, 'days')) || 90, scopeOf(req)))));
  r.post('/api/obligations/:id/done', wrap(async (req, res) => { await Obligation.update({ done: true }, { where: { id: req.params.id } }); res.json({ ok: true }); }));
  r.get('/api/suppliers', wrap(async (req, res) => res.json(await insights.supplierScorecards(scopeOf(req)))));
  r.get('/api/recommendations', wrap(async (req, res) => res.json(await insights.recommendation({ siteId: int(q(req, 'site')), utility: q(req, 'utility', 'electricity') }))));
  r.get('/api/assets', wrap(async (req, res) => res.json(await Asset.findAll({ where: q(req, 'site') ? { SiteId: int(q(req, 'site')) } : {}, include: [Site] }))));
  r.get('/api/sites', wrap(async (_req, res) => res.json(await Site.findAll({ include: [Customer], order: [['name', 'ASC']] }))));
  r.get('/api/suppliers/list', wrap(async (_req, res) => res.json(await Supplier.findAll({ order: [['name', 'ASC']] }))));

  // ── notifications & preferences ──
  r.get('/api/notifications', wrap(async (req, res) => res.json(await Notification.findAll({ where: { AppUserId: req.user.id }, order: [['createdAt', 'DESC']], limit: 100 }))));
  r.post('/api/notifications/read', wrap(async (req, res) => {
    await Notification.update({ readAt: new Date() }, { where: { AppUserId: req.user.id, readAt: { [Op.is]: null }, ...(req.body.id ? { id: req.body.id } : {}) } });
    res.json({ ok: true });
  }));
  r.put('/api/me/preferences', wrap(async (req, res) => {
    const u = await AppUser.findByPk(req.user.id);
    if (!u) return res.status(400).json({ error: 'service account has no preferences' });
    const { channels, docTypes } = req.body;
    // docTypes: null = follow my roles; an array narrows to those kinds.
    if (docTypes !== null && !(Array.isArray(docTypes) && docTypes.every((k) => k in ROUTING))) {
      return res.status(400).json({ error: 'docTypes must be null or a list of known kinds' });
    }
    if (!channels || typeof channels !== 'object' || !['email', 'inapp', 'ems'].every((k) => typeof channels[k] === 'boolean')) {
      return res.status(400).json({ error: 'channels must set email, inapp and ems to true/false' });
    }
    await u.update({ channels: { email: channels.email, inapp: channels.inapp, ems: channels.ems }, docTypes });
    res.json({ ok: true });
  }));
  // Settings → Deadlines & renewals (everyone reads; admins change, which moves the dates).
  r.get('/api/settings/deadlines', wrap(async (_req, res) => res.json(await deadlineSettings())));
  r.put('/api/settings/deadlines', requireRole('admin'), wrap(async (req, res) => {
    const r2 = await saveDeadlineSettings(req.body || {});
    if (!r2.ok) return res.status(400).json({ error: r2.error });
    res.json({ ...r2.settings, sync: await syncAllObligations() });
  }));
  r.get('/api/users', requireRole('admin'), wrap(async (_req, res) => res.json(await AppUser.findAll({ attributes: { exclude: ['passwordHash'] } }))));
  r.post('/api/users', requireRole('admin'), wrap(async (req, res) => {
    const { email, name, roles, password } = req.body;
    const [u] = await AppUser.upsert({ email: String(email).toLowerCase(), name, roles, ...(password ? { passwordHash: hashPassword(password) } : {}) });
    res.status(201).json({ id: u.id });
  }));

  // ── categories (Settings → Categories) ──
  const cleanFields = (fields) => (Array.isArray(fields) ? fields : [])
    .map((f) => ({ key: slugify(f.key || f.label), label: String(f.label || '').slice(0, 80), description: String(f.description || '').slice(0, 200) }))
    .filter((f) => f.key && f.label).slice(0, 25);
  const cleanRoles = (roles) => (Array.isArray(roles) ? roles.filter((r) => ROLES.includes(r)) : []);
  const catFields = (b) => ({
    ...(b.label != null ? { label: String(b.label).slice(0, 80) } : {}),
    ...(b.description != null ? { description: String(b.description).slice(0, 300) } : {}),
    ...(b.icon != null ? { icon: CAT_ICONS.includes(b.icon) ? b.icon : 'tag' } : {}),
    ...(b.enabled != null ? { enabled: Boolean(b.enabled) } : {}),
    ...(b.roles != null ? { roles: cleanRoles(b.roles) } : {}),
    ...(b.fields != null ? { fields: cleanFields(b.fields) } : {}),
  });
  r.get('/api/categories', wrap(async (_req, res) => res.json({ categories: await getCategories({ fresh: true }), icons: CAT_ICONS })));
  r.put('/api/categories/:key', requireRole('admin'), wrap(async (req, res) => {
    const c = await DocCategory.findOne({ where: { key: req.params.key } });
    if (!c) return res.status(404).end();
    await c.update(catFields(req.body)); invalidateCategories();
    res.json(c);
  }));
  r.post('/api/categories', requireRole('admin'), wrap(async (req, res) => {
    const key = slugify(req.body.key || req.body.label);
    if (!key || !req.body.label) return res.status(400).json({ error: 'label required' });
    if (await DocCategory.findOne({ where: { key } })) return res.status(409).json({ error: `category "${key}" exists` });
    const c = await DocCategory.create({ key, builtin: false, enabled: true, icon: 'tag', roles: [], fields: [], ...catFields(req.body) });
    invalidateCategories();
    res.status(201).json(c);
  }));
  r.delete('/api/categories/:key', requireRole('admin'), wrap(async (req, res) => {
    const c = await DocCategory.findOne({ where: { key: req.params.key } });
    if (!c) return res.status(404).end();
    if (c.builtin) return res.status(400).json({ error: 'built-in categories can be disabled, not deleted' });
    await c.destroy(); invalidateCategories();
    res.json({ ok: true });
  }));

  // ── document sources (Settings → Document sources) ──
  r.get('/api/sources', requireRole('admin'), wrap(async (_req, res) => res.json(await WatchFolder.findAll({ include: [Customer, Site], order: [['path', 'ASC']] }))));
  const srcFields = (b) => ({
    path: String(b.path || '').trim().replace(/\/+$/, '') || '/', label: b.label ? String(b.label).slice(0, 120) : null,
    mode: b.mode === 'customer' ? 'customer' : 'customers', enabled: b.enabled !== false,
    CustomerId: b.mode === 'customer' ? int(b.customerId) ?? null : null, SiteId: b.mode === 'customer' ? int(b.siteId) ?? null : null,
  });
  r.post('/api/sources', requireRole('admin'), wrap(async (req, res) => {
    const f = srcFields(req.body);
    if (f.mode === 'customer' && !f.CustomerId) return res.status(400).json({ error: 'a single-customer folder needs a customer' });
    res.status(201).json(await WatchFolder.create(f));
  }));
  r.put('/api/sources/:id', requireRole('admin'), wrap(async (req, res) => {
    const w = await WatchFolder.findByPk(req.params.id);
    if (!w) return res.status(404).end();
    const f = srcFields({ ...w.get({ plain: true }), customerId: w.CustomerId, siteId: w.SiteId, ...req.body });
    if (f.mode === 'customer' && !f.CustomerId) return res.status(400).json({ error: 'a single-customer folder needs a customer' });
    await w.update(f);
    res.json(w);
  }));
  r.delete('/api/sources/:id', requireRole('admin'), wrap(async (req, res) => { await WatchFolder.destroy({ where: { id: req.params.id } }); res.json({ ok: true }); }));
  r.get('/api/nextcloud/browse', requireRole('admin'), wrap(async (req, res) => {
    if (!config.nextcloud.password) return res.status(503).json({ error: 'Nextcloud is not connected (NEXTCLOUD_APP_PASSWORD not set)' });
    try { res.json({ path: q(req, 'path', '/'), folders: await browseNextcloud(q(req, 'path', '/')) }); } catch (e) { res.status(502).json({ error: `Nextcloud: ${e.message}` }); }
  }));
  r.get('/api/customers', wrap(async (_req, res) => res.json(await Customer.findAll({ include: [Site], order: [['name', 'ASC']] }))));
  r.get('/api/equipment-quotes', wrap(async (req, res) => res.json(await EquipmentQuote.findAll({
    where: await scopeWhere(scopeOf(req), { utilityField: 'kind' }), include: [Site], order: [['quotedAt', 'DESC']] }))));
  r.get('/api/works-quotes', wrap(async (req, res) => res.json(await WorksQuote.findAll({
    where: q(req, 'site') ? { SiteId: int(q(req, 'site')) } : {}, include: [Site], order: [['quotedAt', 'DESC']],
  }))));

  // ── ops ──
  r.post('/api/admin/poll', requireRole('admin'), wrap(async (_req, res) => res.json(await pollNextcloud())));
  r.post('/api/admin/sync-sites', requireRole('admin'), wrap(async (_req, res) => res.json(await syncSites())));

  // ── UI (static SPA) ──
  r.use(express.static(path.join(here, 'public'), { index: 'index.html', maxAge: '5m' }));
  r.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(here, 'public', 'index.html')));

  r.use((err, _req, res, _next) => {
    console.error('[web]', err);
    res.status(500).json({ error: err.message });
  });

  app.use(config.basePath || '/', r);
  return app;
}
