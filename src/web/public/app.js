// Hash-routed SPA. Relative API paths so it works at / and behind /contracts/.
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (v) => (v == null ? '—' : new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v));
const num = (v, d = 1) => (v == null ? '—' : Number(v).toFixed(d));
const pill = (t, cls = t) => `<span class="pill ${esc(cls)}">${esc(t)}</span>`;
let charts = [];

async function api(path, opts = {}) {
  const res = await fetch(`api/${path}`, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
  if (res.status === 401) { me = null; renderLogin(); throw new Error('unauthenticated'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}
const qs = () => new URLSearchParams(location.hash.split('?')[1] || '');
const setQs = (p) => { location.hash = `${location.hash.split('?')[0]}?${new URLSearchParams(Object.entries(p).filter(([, v]) => v !== '' && v != null))}`; };

let sites = [];
async function siteSelect(selected, { all = true } = {}) {
  if (!sites.length) sites = await api('sites');
  return `<label>Site<select name="site">${all ? `<option value="">All</option>` : ``}${sites.map((s) => `<option value="${s.id}" ${String(s.id) === String(selected) ? 'selected' : ''}>${esc(s.Customer?.name ? `${s.Customer.name} / ` : '')}${esc(s.name)}</option>`).join('')}</select></label>`;
}
const utilSelect = (u = 'electricity') => `<label>Utility<select name="utility">${['electricity', 'gas', 'water', 'heat', 'telecom', 'insurance', 'maintenance'].map((x) => `<option ${x === u ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`;
function bindFilters(extra = {}) {
  const f = $('.filters');
  f?.addEventListener('change', () => setQs({ ...extra, ...Object.fromEntries(new FormData(f)) }));
}

// ── screens ──
const routes = {
  '': async () => {
    const d = await api('dashboard');
    view.innerHTML = `<h1>Overview</h1>
      <div class="grid">
        ${kpi(d.docs, 'documents')}${kpi(d.review, 'need review', '#/documents?status=review')}${kpi(d.offers, 'open offers', '#/offers')}
        ${kpi(d.contracts, 'active contracts', '#/renewals')}${kpi(d.differing, 'invoices differ', '#/invoices?status=differs')}
      </div>
      <h2>Deadlines (60 days)</h2>${obligationsTable(d.obligations)}
      <h2>Renewal timeframe</h2>${renewalsTable(d.renewals.slice(0, 8))}`;
  },

  documents: async () => {
    const p = qs();
    const docs = await api(`documents?${p}`);
    view.innerHTML = `<h1>Documents</h1>
      <div class="drop" id="drop" role="button" tabindex="0" aria-label="Add documents: drop files here or press Enter to browse">
        <svg class="drop-icon" aria-hidden="true"><use href="#i-upload"/></svg>
        <div class="drop-text"><b class="drop-title">Drop documents here</b> <span class="muted">or click to browse</span>
          <div class="muted small">Contracts, offers, invoices, receipts, nameplate photos — PDF, Word (.docx), JPG, PNG, TXT. Also works by saving into the customer's <b>Inbox</b> folder in Nextcloud.</div></div>
        <input type="file" id="file" multiple accept="${ACCEPT}" hidden>
      </div>
      <ul class="uploads" id="uploads"></ul>
      <form class="filters"><label>Search<input name="q" value="${esc(p.get('q') || '')}"></label>
        <label>Type<select name="type"><option value="">All</option>${['contract', 'offer', 'invoice', 'credit_note', 'advance_payment', 'bank_statement', 'receipt', 'asset_nameplate', 'installation_picture', 'asset_guarantee', 'other'].map((t) => `<option ${p.get('type') === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label></form>
      <div class="wrap"><table><tr><th>Date</th><th>Title</th><th>Type</th><th>Industry</th><th>Customer / site</th><th>Status</th></tr>
      ${docs.map((d) => `<tr><td>${esc(d.documentDate || d.createdAt?.slice(0, 10))}</td><td><a href="#/document?id=${d.id}">${esc(d.title || d.fileName)}</a></td>
        <td>${esc(d.docType)}</td><td>${esc(d.industry)}</td><td>${esc([d.Customer?.name, d.Site?.name].filter(Boolean).join(' / '))}</td><td>${pill(d.status)}</td></tr>`).join('')}</table></div>`;
    bindFilters();
    const drop = $('#drop');
    const input = $('#file');
    const list = $('#uploads');
    const OUTCOME = { extracted: ['Read', 'ok'], review: ['Needs review', 'review'], duplicate: ['Already filed', 'info'], failed: ['Could not read', 'failed'] };
    const send = async (files) => {
      const items = [...files].map((f) => {
        const li = document.createElement('li');
        li.innerHTML = `<svg aria-hidden="true"><use href="#i-documents"/></svg><span class="name">${esc(f.name)}</span><span class="muted size">${Math.max(1, Math.round(f.size / 1024))} KB</span><span class="state"></span>`;
        list.prepend(li);
        return { f, li };
      });
      for (const { f, li } of items) {
        const state = li.querySelector('.state');
        if (!ACCEPT.split(',').some((ext) => f.name.toLowerCase().endsWith(ext))) { state.innerHTML = pill('Not a supported file', 'failed'); continue; }
        state.innerHTML = '<span class="spinner" aria-label="Reading"></span> <span class="muted">Reading…</span>';
        try {
          const r = await fetch('api/documents', { method: 'POST', body: f, headers: { 'x-file-name': encodeURIComponent(f.name), 'Content-Type': f.type || 'application/octet-stream' } });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || r.statusText);
          const [label, cls] = OUTCOME[j.outcome] || [j.outcome, 'info'];
          state.innerHTML = `${pill(label, cls)} ${j.docType ? `<a href="#/document?id=${j.id}">${esc(KIND_LABEL[j.docType] || j.docType)}</a>` : ''}${j.error ? ` <span class="muted" title="${esc(j.error)}">${esc(j.error.length > 70 ? `${j.error.slice(0, 70)}…` : j.error)}</span>` : ''}`;
        } catch (e) {
          state.innerHTML = `${pill('Upload failed', 'failed')} <span class="muted">${esc(e.message)}</span>`;
        }
      }
      setTimeout(() => location.hash.startsWith('#/documents') && render(), 1500);
    };
    const browse = () => input.click();
    drop.addEventListener('click', browse);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); browse(); } });
    // Count enter/leave so moving over child elements doesn't flicker the highlight.
    let depth = 0;
    drop.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; drop.classList.add('over'); });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    drop.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.classList.remove('over'); } });
    drop.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; drop.classList.remove('over'); send(e.dataTransfer.files); });
    input.addEventListener('change', () => { send(input.files); input.value = ''; });
  },

  document: async () => {
    const d = await api(`documents/${qs().get('id')}`);
    view.innerHTML = `<h1>${esc(d.title || d.fileName)}</h1>
      <p>${pill(d.docType || '?', '')} ${pill(d.industry || '?', '')} ${pill(d.status)} <span class="muted">confidence ${Math.round((d.confidence || 0) * 100)}% · ${esc(d.model || '')}</span></p>
      <p>${esc(d.summary)}</p><p><a href="api/documents/${d.id}/file" target="_blank">Open original</a> · <span class="muted">${esc(d.sourcePath || '')}</span></p>
      ${d.error ? `<p class="failed">${esc(d.error)}</p>` : ''}
      <h2>Extracted data</h2><pre>${esc(JSON.stringify(d.extraction, null, 2))}</pre>`;
  },

  offers: async () => {
    const p = qs();
    // A comparison is per site: offers are priced on THAT site's volume.
    if (!p.get('site')) {
      const withOffers = await api('contracts?kind=offer');
      const first = withOffers.find((c) => c.SiteId)?.SiteId ?? (await api('sites'))[0]?.id;
      if (first) return setQs({ site: first, utility: p.get('utility') || 'electricity' });
    }
    const r = await api(`offers/compare?${p}`);
    view.innerHTML = `<h1>Offer comparison</h1>
      <form class="filters">${await siteSelect(p.get('site'), { all: false })}${utilSelect(p.get('utility') || 'electricity')}
        <label>Period from<input type="date" name="from" value="${esc(p.get('from') || '')}"></label><label>to<input type="date" name="to" value="${esc(p.get('to') || '')}"></label>
        <label>Weight price<input type="number" step="0.05" name="wPrice" value="${p.get('wPrice') || r.weights.price.toFixed(2)}" style="width:80px"></label>
        <label>risk<input type="number" step="0.05" name="wRisk" value="${p.get('wRisk') || r.weights.risk.toFixed(2)}" style="width:80px"></label>
        <label>service<input type="number" step="0.05" name="wService" value="${p.get('wService') || r.weights.service.toFixed(2)}" style="width:80px"></label>
        <label class="check inline"><input type="checkbox" name="superseded" value="1" ${p.get('superseded') === '1' ? 'checked' : ''}><span>Show superseded versions</span></label></form>
      <p class="muted">Priced on ${num(r.assumptions.volumeMWhPerYear, 0)} MWh/yr and indices ${esc(Object.entries(r.assumptions.indices || {}).map(([k, v]) => `${k} ${num(v)}`).join(', ') || '(EMS market data unavailable)')}.</p>
      <div class="row">${r.best ? `<div class="card best"><b>Best: ${esc(r.best.supplier)}</b><br>${esc(r.best.why)}</div>` : ''}
        ${r.worst ? `<div class="card worst"><b>Worst: ${esc(r.worst.supplier)}</b><br>${esc(r.worst.why)}</div>` : ''}
        <div class="card"><b>Spread</b><br>${eur(r.spread)} / year between cheapest and dearest</div></div>
      <h2>Ranking</h2><div class="wrap"><table><tr><th>Supplier</th><th>Offered</th><th>Period</th><th class="n">€/MWh</th><th class="n">€/year</th><th>Risk</th><th class="n">Service</th><th class="n">Score</th></tr>
      ${r.rows.map((o) => `<tr><td><a href="#/contract?id=${o.id}">${esc(o.supplier)}</a> ${o.expired ? pill('expired', 'muted') : ''}${o.supersededBy ? ` ${pill('superseded', 'muted')}` : ''}</td><td>${esc(o.offeredAt)}</td>
        <td>${esc(o.period.start)} → ${esc(o.period.end)}</td><td class="n">${num(o.perMWh, 2)}</td><td class="n">${eur(o.annualCost)}${o.unpriced.length ? ` <span class="pill warning" title="${esc(o.unpriced.join(', '))}">partial</span>` : ''}</td>
        <td>${pill(`${o.risk.level} ${o.risk.score}`, o.risk.level)}</td><td class="n">${o.scores.service}</td><td class="n"><b>${o.total}</b></td></tr>`).join('')}</table></div>
      ${r.superseded && p.get('superseded') !== '1' ? `<p class="muted small">${r.superseded} earlier version(s) of re-issued offers hidden — each supplier is ranked on its latest offer.</p>` : ''}
      <h2>Offers through time</h2><div class="card"><canvas id="tl"></canvas></div>`;
    bindFilters();
    const bySupplier = {};
    for (const t of r.timeline) (bySupplier[t.supplier] ??= []).push({ x: t.offeredAt, y: t.perMWh });
    chart('tl', { type: 'line', data: { datasets: Object.entries(bySupplier).map(([label, data]) => ({ label, data, tension: 0.2 })) }, options: { parsing: { xAxisKey: 'x', yAxisKey: 'y' }, scales: { x: { type: 'category', labels: [...new Set(r.timeline.map((t) => t.offeredAt))] }, y: { title: { display: true, text: '€/MWh' } } } } });
  },

  contract: async () => {
    const c = await api(`contracts/${qs().get('id')}`);
    const t = c.terms || {};
    view.innerHTML = `<h1>${esc(c.supplierName)} — ${esc(c.utility)} ${esc(c.kind)}</h1>
      <p>${pill(c.status, '')} ${pill(`risk ${c.riskLevel} ${c.riskScore}`, c.riskLevel)} <span class="muted">${esc(c.Site?.name || 'no site matched')}</span></p>
      <div class="grid">${kv('Start', c.startDate)}${kv('End', c.endDate)}${kv('Notice', c.noticePeriodDays != null ? `${c.noticePeriodDays} days` : '—')}${kv('Tacit renewal', c.autoRenewal ? 'yes' : 'no')}${kv('Volume', t.contractedVolumeMWh ? `${t.contractedVolumeMWh} MWh` : '—')}${kv('Tolerance', t.volumeTolerancePct != null ? `±${t.volumeTolerancePct}%` : '—')}</div>
      <h2>Price components</h2><div class="wrap"><table><tr><th>Name</th><th>Kind</th><th>Unit</th><th class="n">Price</th><th>Index</th><th class="n">Coef.</th><th class="n">Adder</th><th>Formula</th></tr>
      ${(t.priceComponents || []).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.kind)}</td><td>${esc(p.unit)}</td><td class="n">${p.unitPrice ?? ''}</td><td>${esc(p.index || '')}</td><td class="n">${p.coefficient ?? ''}</td><td class="n">${p.adder ?? ''}</td><td>${esc(p.formula || '')}</td></tr>`).join('')}</table></div>
      <h2>Risk factors</h2><ul>${(c.riskFactors || []).map((f) => `<li><b>+${f.points}</b> ${esc(f.reason)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
      <h2>Obligations</h2>${obligationsTable(c.Obligations || [])}
      <h2>Key terms</h2><ul>${(t.keyTerms || []).map((k) => `<li>${esc(k)}</li>`).join('')}</ul>
      <p><a href="#/document?id=${c.DocumentId}">Source document</a></p>`;
  },

  budget: async () => {
    const p = qs();
    if (!p.get('site')) { if (!sites.length) sites = await api('sites'); if (sites[0]) return setQs({ site: sites[0].id, utility: 'electricity' }); }
    const b = await api(`budget?${p}`);
    const T = b.totals;
    view.innerHTML = `<h1>Budget — ${esc(b.site || '')} ${esc(b.utility)} ${b.year}</h1>
      <form class="filters">${await siteSelect(p.get('site'), { all: false })}${utilSelect(p.get('utility') || 'electricity')}<label>Year<input type="number" name="year" value="${b.year}" style="width:90px"></label></form>
      <div class="grid">${kpi(eur(T.budget), 'budget YTD')}${kpi(eur(T.advance), 'advances YTD')}${kpi(eur(T.actual), 'actual YTD')}${kpi(eur(T.variance), 'variance vs budget')}${kpi(eur(T.advanceGap), T.advanceGap >= 0 ? 'refund expected' : 'top-up expected')}</div>
      <div class="card"><canvas id="bud"></canvas></div>
      <h2>Variance explained (YTD)</h2><div class="grid">${kpi(eur(T.effects.weather), 'weather')}${kpi(eur(T.effects.usage), 'usage')}${kpi(eur(T.effects.market), 'market (open position)')}${kpi(eur(T.effects.hedge), 'hedge vs budget')}</div>
      <h2>Monthly</h2><div class="wrap"><table><tr><th>Month</th><th class="n">Budget</th><th class="n">Advance</th><th class="n">Actual</th><th>Source</th><th class="n">Hedged</th><th class="n">Variance</th><th>Why</th></tr>
      ${b.rows.map((m) => `<tr><td>${m.month}</td><td class="n">${eur(m.budget)}</td><td class="n">${eur(m.advance)}</td><td class="n">${eur(m.actual)}</td><td>${esc(m.actualSource || '')}</td><td class="n">${Math.round(m.hedged.share * 100)}%</td><td class="n">${eur(m.variance)}</td><td>${m.explanation.map(esc).join('<br>')}</td></tr>`).join('')}</table></div>`;
    bindFilters();
    chart('bud', { type: 'bar', data: { labels: b.rows.map((m) => m.month), datasets: [
      { label: 'Budget', data: b.rows.map((m) => m.budget) }, { label: 'Advance', data: b.rows.map((m) => m.advance) },
      { label: 'Actual', data: b.rows.map((m) => m.actual) },
    ] } });
  },

  invoices: async () => {
    const p = qs();
    const list = await api(`invoices?${p}`);
    view.innerHTML = `<h1>Invoice verification</h1>
      <form class="filters"><label>Status<select name="status"><option value="">All</option>${['differs', 'ok', 'unverified', 'pending'].map((s) => `<option ${p.get('status') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>${await siteSelect(p.get('site'))}</form>
      <div class="wrap"><table><tr><th>Number</th><th>Supplier</th><th>Site</th><th>Period</th><th class="n">Excl. VAT</th><th>Result</th><th class="n">Impact</th></tr>
      ${list.map((i) => `<tr><td><a href="#/invoice?id=${i.id}">${esc(i.number)}</a></td><td>${esc(i.supplierName)}</td><td>${esc(i.Site?.name || '')}</td><td>${esc(i.periodStart)} → ${esc(i.periodEnd)}</td>
        <td class="n">${eur(i.totalExclVat)}</td><td>${pill(i.verificationStatus)}</td><td class="n">${eur(i.verification?.impact)}</td></tr>`).join('')}</table></div>`;
    bindFilters();
  },

  invoice: async () => {
    const id = qs().get('id');
    const i = await api(`invoices/${id}`);
    const v = i.verification || { lines: [], findings: [] };
    view.innerHTML = `<h1>Invoice ${esc(i.number)} — ${esc(i.supplierName)}</h1>
      <p>${pill(i.verificationStatus)} ${esc(v.summary || '')}</p>
      <p><button id="reverify" class="ghost">Re-verify against EMS</button> <button id="dispute">Open dispute</button> <a href="#/document?id=${i.DocumentId}">Source document</a></p>
      <h2>Lines: EMS vs. invoice</h2><div class="wrap"><table><tr><th>Line</th><th>Category</th><th class="n">Qty</th><th>Unit</th><th class="n">Unit price</th><th class="n">Amount</th><th>Check</th></tr>
      ${(v.lines || []).map((l) => `<tr><td>${esc(l.description)}</td><td>${esc(l.category)}</td><td class="n">${l.quantity ?? ''}</td><td>${esc(l.unit || '')}</td><td class="n">${l.unitPrice ?? ''}</td><td class="n">${eur(l.amount)}</td>
        <td>${l.issues.length ? l.issues.map((x) => `<div class="differs">${esc(x.message)}${x.delta != null ? ` (${eur(x.delta)})` : ''}</div>`).join('') : pill('ok')}</td></tr>`).join('')}</table></div>
      ${v.findings?.length ? `<h2>Totals</h2><ul>${v.findings.map((f) => `<li class="differs">${esc(f.message)}</li>`).join('')}</ul>` : ''}
      <p class="muted">EMS coverage of the period: ${v.context?.measuredCoverage != null ? `${Math.round(v.context.measuredCoverage * 100)}%` : 'n/a'}.</p>`;
    $('#reverify').onclick = async () => { await api(`invoices/${id}/verify`, { method: 'POST' }); render(); };
    $('#dispute').onclick = async () => { const notes = prompt('Dispute note for the supplier'); if (notes != null) { await api(`invoices/${id}/dispute`, { method: 'POST', body: JSON.stringify({ notes }) }); render(); } };
  },

  renewals: async () => {
    const [r, o] = await Promise.all([api('renewals?days=730'), api('obligations?days=365')]);
    view.innerHTML = `<h1>Renewal timeframe</h1>${renewalsTable(r)}<h2>All open obligations (12 months)</h2>${obligationsTable(o)}`;
    view.querySelectorAll('[data-done]').forEach((b) => (b.onclick = async () => { await api(`obligations/${b.dataset.done}/done`, { method: 'POST' }); render(); }));
  },

  suppliers: async () => {
    const s = await api('suppliers');
    view.innerHTML = `<h1>Supplier performance</h1><div class="wrap"><table><tr><th>Supplier</th><th class="n">Score</th><th class="n">Invoice accuracy</th><th class="n">Verified</th><th class="n">Over-billed</th><th class="n">On time</th><th class="n">Disputes</th><th class="n">Response (days)</th></tr>
      ${s.map((x) => `<tr><td>${esc(x.supplier)}</td><td class="n"><b>${x.score ?? '—'}</b></td><td class="n">${x.metrics.invoiceAccuracy ?? '—'}%</td><td class="n">${x.metrics.invoicesVerified}</td><td class="n">${eur(x.metrics.overbilledEur)}</td><td class="n">${x.metrics.timeliness ?? '—'}%</td><td class="n">${x.metrics.disputes}</td><td class="n">${x.metrics.avgResponseDays ?? '—'}</td></tr>`).join('')}</table></div>`;
  },

  recommendations: async () => {
    const p = qs();
    if (!p.get('site')) { if (!sites.length) sites = await api('sites'); if (sites[0]) return setQs({ site: sites[0].id, utility: 'electricity' }); }
    const r = await api(`recommendations?${p}`);
    view.innerHTML = `<h1>Procurement advice</h1><form class="filters">${await siteSelect(p.get('site'), { all: false })}${utilSelect(p.get('utility') || 'electricity')}</form>
      <p class="muted">Expected volume after planned investments: ${num(r.futureAnnualMWh, 0)} MWh/yr · generated ${esc(r.generatedAt.slice(0, 16).replace('T', ' '))}</p>
      ${r.recommendations.map((x) => `<div class="card" style="margin-bottom:10px">${pill(x.priority)} <b>${esc(x.action)}</b><br>${esc(x.why)}</div>`).join('') || '<p class="muted">No recommendations.</p>'}`;
    bindFilters();
  },

  notifications: async () => {
    const list = await api('notifications');
    view.innerHTML = `<h1>Notifications</h1>
      ${list.length ? `<p class="toolbar"><button class="ghost" id="readall">Mark all read</button> <a href="#/settings">Notification settings</a></p>
      <div class="wrap"><table>${list.map((n) => `<tr><td>${pill(n.severity)}</td><td>${n.readAt ? '' : '●'}</td><td><a href="#${esc(n.href || '/')}">${esc(n.title)}</a><div class="muted">${esc(n.body || '').replace(/\n/g, '<br>')}</div></td><td class="muted">${esc(n.createdAt.slice(0, 16).replace('T', ' '))}</td></tr>`).join('')}</table></div>`
    : '<div class="card empty">No notifications yet. Choose what you hear about in <a href="#/settings">Settings</a>.</div>'}`;
    $('#readall')?.addEventListener('click', async () => { await api('notifications/read', { method: 'POST', body: '{}' }); render(); });
  },

  settings: async () => {
    const meNow = await api('me');
    me = meNow;
    const isAdmin = (me.roles || []).includes('admin');
    const ch = { email: true, inapp: true, ems: true, ...(me.channels || {}) };
    const kinds = Object.keys(me.routing || {});
    const roleDefault = (k) => (me.routing[k] || []).some((r) => (me.roles || []).includes(r)) || isAdmin;
    const custom = Array.isArray(me.docTypes);
    const users = isAdmin && me.id ? await api('users') : [];
    view.innerHTML = `<h1>Settings</h1>
      <section class="card settings-block">
        <h2>Profile</h2>
        <div class="grid">${kv('Name', me.name || '—')}${kv('E-mail', me.email)}${kv('Roles', (me.roles || []).join(', ') || '—')}</div>
        <p class="muted">Roles decide which documents and events reach you by default; an admin changes them below.</p>
      </section>

      <section class="card settings-block">
        <h2>Notifications</h2>
        <form id="prefs">
          <fieldset><legend>Where</legend>
            ${[['email', 'E-mail', 'A mail per event'], ['inapp', 'Notification centre', 'The bell in this app'], ['ems', 'EMS bell', "The EMS notification bell of the site's organisation"]]
              .map(([k, l, h]) => `<label class="check"><input type="checkbox" name="ch_${k}" ${ch[k] ? 'checked' : ''}><span><b>${l}</b><br><span class="muted">${h}</span></span></label>`).join('')}
          </fieldset>
          <fieldset><legend>What</legend>
            <label class="check"><input type="radio" name="mode" value="roles" ${custom ? '' : 'checked'}><span><b>Follow my roles</b> <span class="muted">(recommended)</span></span></label>
            <label class="check"><input type="radio" name="mode" value="custom" ${custom ? 'checked' : ''}><span><b>Only these</b> <span class="muted">— narrows what your roles already receive</span></span></label>
            <div class="kinds" id="kinds">${kinds.map((k) => `<label class="check"><input type="checkbox" name="k_${k}" ${custom ? (me.docTypes.includes(k) ? 'checked' : '') : (roleDefault(k) ? 'checked' : '')}><span>${esc(KIND_LABEL[k] || k)}</span></label>`).join('')}</div>
          </fieldset>
          <p><button>Save</button> <span class="muted" id="saved"></span></p>
        </form>
      </section>

      ${isAdmin ? `<section class="card settings-block">
        <h2>Users &amp; roles</h2>
        ${users.length ? `<div class="wrap"><table><tr><th>Name</th><th>E-mail</th><th>Roles</th><th></th></tr>
          ${users.map((u) => `<tr><td>${esc(u.name || '')}</td><td>${esc(u.email)}</td><td>${(u.roles || []).map((r) => pill(r, 'info')).join(' ')}</td><td class="n"><button class="ghost" data-edit="${u.id}">Edit</button></td></tr>`).join('')}</table></div>` : ''}
        <form id="userForm" class="user-form">
          <h3 id="userFormTitle">Add user</h3>
          <div class="filters">
            <label>E-mail<input name="email" type="email" required></label>
            <label>Name<input name="name"></label>
            <label>Password<input name="password" type="password" autocomplete="new-password" placeholder="leave empty to keep"></label>
          </div>
          <div class="kinds">${(me.allRoles || []).map((r) => `<label class="check"><input type="checkbox" name="r_${r}"><span>${esc(r)}</span></label>`).join('')}</div>
          <p><button>Save user</button> <button type="button" class="ghost" id="userReset">Clear</button> <span class="muted" id="userSaved"></span></p>
        </form>
      </section>` : ''}`;

    const form = $('#prefs');
    const syncKinds = () => { const c = form.mode.value === 'custom'; $('#kinds').classList.toggle('disabled', !c); $('#kinds').querySelectorAll('input').forEach((i) => { i.disabled = !c; }); };
    form.querySelectorAll('input[name=mode]').forEach((i) => i.addEventListener('change', syncKinds));
    syncKinds();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const channels = { email: f.has('ch_email'), inapp: f.has('ch_inapp'), ems: f.has('ch_ems') };
      const docTypes = f.get('mode') === 'custom' ? kinds.filter((k) => f.has(`k_${k}`)) : null;
      await api('me/preferences', { method: 'PUT', body: JSON.stringify({ channels, docTypes }) });
      me = null;
      $('#saved').textContent = 'Saved';
    };

    if (isAdmin) {
      const uf = $('#userForm');
      const fill = (u) => {
        uf.reset();
        $('#userFormTitle').textContent = u ? `Edit ${u.email}` : 'Add user';
        if (!u) return;
        uf.email.value = u.email; uf.email.readOnly = true; uf.name.value = u.name || '';
        (u.roles || []).forEach((r) => { if (uf[`r_${r}`]) uf[`r_${r}`].checked = true; });
      };
      view.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => { fill(users.find((u) => String(u.id) === b.dataset.edit)); uf.scrollIntoView({ behavior: 'smooth' }); }));
      $('#userReset').onclick = () => { uf.email.readOnly = false; fill(null); };
      uf.onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(uf);
        const roles = (me?.allRoles || meNow.allRoles).filter((r) => f.has(`r_${r}`));
        if (!roles.length) { $('#userSaved').textContent = 'Pick at least one role'; return; }
        await api('users', { method: 'POST', body: JSON.stringify({ email: f.get('email'), name: f.get('name'), roles, password: f.get('password') || undefined }) });
        render();
      };
    }
  },
};

// Same set the server pipeline accepts (src/ingest/nextcloud.js).
const ACCEPT = '.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.eml';

const KIND_LABEL = {
  contract: 'New contract', offer: 'New offer', invoice: 'New invoice', credit_note: 'Credit note', advance_payment: 'Advance payment',
  bank_statement: 'Bank statement', receipt: 'Purchase document / receipt', asset_nameplate: 'Asset nameplate', installation_picture: 'Installation picture',
  asset_guarantee: 'Guarantee', invoice_differs: 'Invoice differs from EMS', high_risk: 'High-risk contract or offer', deadline: 'Deadlines & renewals',
  recommendation: 'Procurement advice', review_needed: 'Document needs review',
};

// ── helpers ──
const kpi = (v, label, href) => `<div class="card kpi">${href ? `<a href="${href}">` : ''}<b>${esc(v)}</b><span>${esc(label)}</span>${href ? '</a>' : ''}</div>`;
const kv = (k, v) => `<div class="card kpi"><span>${esc(k)}</span><b style="font-size:16px">${esc(v ?? '—')}</b></div>`;
const obligationsTable = (o) => (o.length ? `<div class="wrap"><table><tr><th>Due</th><th>What</th><th>Site</th><th></th></tr>${o.map((x) => `<tr><td>${esc(x.dueDate)}</td><td>${x.ContractId ? `<a href="#/contract?id=${x.ContractId}">${esc(x.title)}</a>` : esc(x.title)}</td><td>${esc(x.Site?.name || '')}</td><td>${x.id ? `<button class="ghost" data-done="${x.id}">Done</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nothing due.</p>');
const renewalsTable = (r) => (r.length ? `<div class="wrap"><table><tr><th>Supplier</th><th>Utility</th><th>Notice deadline</th><th class="n">Days left</th><th>Ends</th><th>Tacit renewal</th></tr>${r.map((x) => `<tr><td><a href="#/contract?id=${x.id}">${esc(x.supplier)}</a></td><td>${esc(x.utility)}</td><td>${esc(x.noticeDeadline)}</td><td class="n">${pill(x.daysToNotice, x.daysToNotice < 30 ? 'high' : x.daysToNotice < 90 ? 'medium' : 'low')}</td><td>${esc(x.endDate)}</td><td>${x.autoRenewal ? 'yes' : 'no'}</td></tr>`).join('')}</table></div>` : '<p class="muted">No contracts ending in this horizon.</p>');
// Charts take colour, type and grid from the brand tokens (brand.css), so they
// follow light/dark and a rebrand without touching this file.
function chart(id, cfg) {
  if (!window.Chart) return;
  const css = getComputedStyle(document.documentElement);
  const tok = (n) => css.getPropertyValue(n).trim();
  const series = [1, 2, 3, 4, 5, 6].map((i) => tok(`--series-${i}`));
  const C = window.Chart;
  C.defaults.font.family = tok('--font-body');
  C.defaults.color = tok('--muted');
  C.defaults.borderColor = tok('--line');
  cfg.data.datasets.forEach((d, i) => {
    const c = series[i % series.length];
    d.borderColor ??= c;
    d.backgroundColor ??= cfg.type === 'line' ? c : `${c}`;
    if (cfg.type === 'line') { d.pointRadius ??= 4; d.pointBackgroundColor ??= c; d.borderWidth ??= 2.5; }
    if (cfg.type === 'bar') { d.borderRadius ??= 4; d.maxBarThickness ??= 26; }
  });
  cfg.options = { maintainAspectRatio: true, ...cfg.options, plugins: { legend: { labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8 } }, ...(cfg.options?.plugins || {}) } };
  charts.push(new C(document.getElementById(id), cfg));
}

function renderLogin() {
  document.body.classList.add('anon');
  view.innerHTML = `<div class="login-wrap"><form class="login card" id="login">
    <header><img src="icon.svg" alt=""><div><h1>Fle<span style="color:var(--nav-accent)">X</span> Procure</h1><p>Contracts, offers and invoices — checked against your energy data</p></div></header>
    <div class="body">
      <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <button>Sign in</button><p class="muted" id="err" style="margin:0"></p>
    </div></form></div>`;
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const res = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    if (res.ok) render(); else $('#err').textContent = 'Invalid credentials';
  };
}

let me = null;
async function render() {
  charts.forEach((c) => c.destroy()); charts = [];
  // Ask who we are BEFORE drawing anything, so a signed-out visitor never sees
  // the menu (the body starts as .anon in the HTML).
  if (!me) {
    const res = await fetch('api/me', { credentials: 'same-origin' });
    if (!res.ok) return renderLogin();
    me = await res.json();
    document.body.classList.remove('anon');
  }
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  document.querySelectorAll('.side nav a, .side-foot a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${name}`));
  try {
    await (routes[name] || routes[''])();
    const n = await api('notifications'); $('#unread').textContent = n.filter((x) => !x.readAt).length || '';
  } catch (e) { if (e.message !== 'unauthenticated') view.innerHTML = `<p class="failed">${esc(e.message)}</p>`; }
}
window.addEventListener('hashchange', render);
// Sidebar wide ⇄ narrow, remembered per browser (state lives only in this browser).
const syncToggle = () => {
  const narrow = document.documentElement.classList.contains('side-narrow');
  const t = $('#sideToggle');
  t.title = narrow ? 'Expand sidebar' : 'Collapse sidebar';
  t.setAttribute('aria-expanded', String(!narrow));
};
$('#sideToggle').addEventListener('click', () => {
  const narrow = document.documentElement.classList.toggle('side-narrow');
  try { localStorage.setItem('fp.side', narrow ? 'narrow' : 'wide'); } catch { /* private mode: not remembered */ }
  syncToggle();
});
syncToggle();
$('#logout').addEventListener('click', async (e) => {
  e.preventDefault();
  await fetch('api/logout', { method: 'POST', credentials: 'same-origin' });
  me = null;
  location.hash = '#/';
  renderLogin();
});
render();
