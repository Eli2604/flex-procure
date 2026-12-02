import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Op } from 'sequelize';
import {
  sequelize, Document, Contract, Invoice, Site, Customer, BudgetLine, Hedge, Obligation, AppUser, Notification, Dispute, Asset, Supplier,
} from '../db/models.js';
import { authenticate, requireUser, requireRole, setSession, clearSession, checkPassword, hashPassword } from './auth.js';
import * as insights from '../services/insights.js';
import { verifyInvoiceRecord } from '../services/verification.js';
import { ingest } from '../ingest/pipeline.js';
import { mimeFor } from '../ingest/nextcloud.js';
import { ROLES, ROUTING } from '../notify/index.js';
import { status as jobStatus, pollNextcloud, syncSites } from '../jobs/worker.js';
import { config } from '../config.js';
import { emsStatus } from '../ems/client.js';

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
  r.get('/api/dashboard', wrap(async (_req, res) => res.json(await insights.dashboard())));
  r.get('/api/documents', wrap(async (req, res) => res.json(await insights.searchDocuments({
    q: q(req, 'q'), docType: q(req, 'type'), industry: q(req, 'industry'), customerId: int(q(req, 'customer')), limit: Math.min(200, int(q(req, 'limit')) || 50),
  }))));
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
    return c ? res.json(c) : res.status(404).end();
  }));
  r.patch('/api/contracts/:id', requireRole('procurement'), wrap(async (req, res) => {
    const c = await Contract.findByPk(req.params.id);
    if (!c) return res.status(404).end();
    const { status, kind, SiteId } = req.body;
    await c.update({ status, kind, SiteId });
    res.json(c);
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
  r.get('/api/invoices', wrap(async (req, res) => res.json(await Invoice.findAll({
    where: { ...(q(req, 'status') ? { verificationStatus: q(req, 'status') } : {}), ...(q(req, 'site') ? { SiteId: int(q(req, 'site')) } : {}) },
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
  r.get('/api/renewals', wrap(async (req, res) => res.json(await insights.renewals({ horizonDays: int(q(req, 'days')) || 365, siteId: int(q(req, 'site')) }))));
  r.get('/api/obligations', wrap(async (req, res) => res.json(await insights.upcomingObligations(int(q(req, 'days')) || 90))));
  r.post('/api/obligations/:id/done', wrap(async (req, res) => { await Obligation.update({ done: true }, { where: { id: req.params.id } }); res.json({ ok: true }); }));
  r.get('/api/suppliers', wrap(async (_req, res) => res.json(await insights.supplierScorecards())));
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
  r.get('/api/users', requireRole('admin'), wrap(async (_req, res) => res.json(await AppUser.findAll({ attributes: { exclude: ['passwordHash'] } }))));
  r.post('/api/users', requireRole('admin'), wrap(async (req, res) => {
    const { email, name, roles, password } = req.body;
    const [u] = await AppUser.upsert({ email: String(email).toLowerCase(), name, roles, ...(password ? { passwordHash: hashPassword(password) } : {}) });
    res.status(201).json({ id: u.id });
  }));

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
