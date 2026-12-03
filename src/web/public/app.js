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
const clean = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null));

// ── Scope: the customer menu (top right) picks a customer or site, the header a utility; every page shows that
// slice. It lives in the URL (shareable, back button works) and is remembered per browser.
// What a customer buys, grouped as the header filter shows it (same as INDUSTRY_GROUPS in llm/schemas.js).
const AREA_GROUPS = [
  ['Utilities', ['electricity', 'gas', 'water', 'heat', 'fuel', 'telecom']],
  ['Services', ['insurance', 'maintenance', 'waste']],
  ['Works', ['installation_works']],
  ['Equipment', ['solar', 'battery', 'chp', 'hvac', 'ev_charging']],
];
const UTILITIES = AREA_GROUPS.flatMap(([, l]) => l);
const AREA_LABEL = { installation_works: 'Works', ev_charging: 'EV charging', chp: 'CHP (WKK)', hvac: 'Heat pumps & HVAC', battery: 'Batteries', fuel: 'Fuel' };
const CAPEX_AREAS = [...AREA_GROUPS[2][1], ...AREA_GROUPS[3][1]];
const isCapex = (u) => CAPEX_AREAS.includes(u);
const SCOPE_KEYS = ['site', 'customer', 'utility'];
const scopeOf = () => { const p = qs(); return Object.fromEntries(SCOPE_KEYS.map((k) => [k, p.get(k) || ''])); };
const scopeQs = (extra = {}) => clean({ ...scopeOf(), ...extra }).toString();
const pageName = () => location.hash.replace(/^#\/?/, '').split('?')[0];
const link = (page, extra = {}) => `#/${page}?${scopeQs(extra)}`;
// Detail pages belong to a list; changing the scope from one returns to that list.
const LIST_OF = { document: 'documents', contract: 'offers', invoice: 'invoices', notifications: '', settings: '' };
const setQs = (p) => { location.hash = `#/${pageName()}?${clean({ ...scopeOf(), ...p })}`; };
const utilLabel = (u) => (u ? AREA_LABEL[u] || u[0].toUpperCase() + u.slice(1) : 'Everything');

let sites = [];
async function loadSites() { if (!sites.length) sites = await api('sites'); return sites; }

// The scope works like an account menu (docs/design/navigation.md, option B): the customer's
// avatar top right opens a card with the current customer and site, "Change site", recently
// used customers and a search across customers, sites, places and EANs. The header names the
// customer and site in text, and a small filter lists only the utilities this scope has.
const AV_COLORS = ['#1A7BD8', '#0B8F7D', '#8A4FD6', '#C0283D', '#B4560F', '#2C6E49', '#D1478B', '#3949AB', '#00838F', '#6D4C41'];
const initials = (name) => (name.match(/\b[A-Z0-9]/g) || [name[0] || '?']).slice(0, 2).join('').toUpperCase();
const avatar = (c, cls = '') => (c
  ? `<span class="av ${cls}" style="background:${AV_COLORS[Number(c.id) % AV_COLORS.length]}" aria-hidden="true">${esc(initials(c.name))}</span>`
  : `<span class="av all ${cls}" aria-hidden="true">All</span>`);
const cityOf = (x) => (x.address || '').match(/\b\d{4}\s+([^,]+)$/)?.[1]?.trim() || 'Other';
const RECENT_KEY = 'fp.recentCustomers';
const recentIds = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const remember = (id) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 6))); } catch { /* not remembered */ } };

function customersOf() {
  const map = new Map();
  for (const x of sites) if (x.Customer) {
    if (!map.has(x.Customer.id)) map.set(x.Customer.id, { id: x.Customer.id, name: x.Customer.name, sites: [] });
    map.get(x.Customer.id).sites.push(x);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function drawScope() {
  await loadSites();
  const sc = scopeOf();
  const page = LIST_OF[pageName()] ?? pageName();
  const to = (patch) => `#/${page}?${clean({ ...sc, ...patch })}`;
  const custs = customersOf();
  const site = sites.find((x) => String(x.id) === sc.site);
  const cust = site?.Customer ? custs.find((c) => c.id === site.Customer.id) : custs.find((c) => String(c.id) === sc.customer);
  if (cust) remember(cust.id);
  const sitesHere = cust ? cust.sites : sites;

  // Header text: who you are acting for, always in words.
  $('#crumb').innerHTML = site
    ? `<b>${esc(site.name)}</b>${cust ? `<a href="${to({ customer: cust.id, site: '' })}">${esc(cust.name)}</a>` : ''}`
    : cust ? `<b>${esc(cust.name)}</b><span>All ${cust.sites.length} site${cust.sites.length === 1 ? '' : 's'}</span>`
      : `<b>All customers</b><span>${custs.length} customers · ${sites.length} sites</span>`;

  // Utility filter: only the utilities this customer or site has documents for.
  const counts = await api(`scope/utilities?${clean({ site: sc.site, customer: sc.customer })}`).catch(() => ({}));
  // Grouped: utilities · services · works · equipment, each only when this scope has some.
  const chip = (u) => `<a href="${to({ utility: u })}" class="${sc.utility === u ? 'on' : ''}" title="${esc(utilLabel(u))}"><svg aria-hidden="true"><use href="#u-${u || 'all'}"/></svg><span>${esc(utilLabel(u))}</span>${u && counts[u] ? `<em>${counts[u]}</em>` : ''}</a>`;
  const groups = AREA_GROUPS.map(([g, l]) => [g, l.filter((u) => counts[u] || sc.utility === u)]).filter(([, l]) => l.length);
  $('#utilFilter').innerHTML = groups.length
    ? chip('') + groups.map(([g, l]) => `<i class="grp-sep" aria-hidden="true"></i><span class="grp-name">${g}</span>${l.map(chip).join('')}`).join('')
    : '';

  // The avatar and its card.
  const acct = $('#acct'); const pop = $('#acctPop');
  acct.innerHTML = avatar(cust, 'round');
  acct.title = `${cust ? cust.name : 'All customers'}${site ? ` · ${site.name}` : ''} — change customer or site`;
  const close = () => { pop.hidden = true; acct.setAttribute('aria-expanded', 'false'); };
  const go = (patch) => { close(); location.hash = to({ customer: '', site: '', ...patch }); };

  const item = (key, av, title, sub, on) => `<button type="button" class="it${on ? ' on' : ''}" data-key="${esc(key)}">${av}<span class="t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${on ? '<span class="chk" aria-label="current">✓</span>' : ''}</button>`;
  const custItem = (c) => item(`c${c.id}`, avatar(c), c.name, `${c.sites.length} site${c.sites.length === 1 ? '' : 's'}`, cust?.id === c.id && !site);
  const siteItem = (x) => item(`s${x.id}`, '<span class="av round site-av" aria-hidden="true"><svg><use href="#i-site"/></svg></span>', x.name, [x.Customer?.name, cityOf(x)].filter(Boolean).join(' · '), site?.id === x.id);
  const MAX = 8;

  const listMain = (q) => {
    if (q) {
      const t = q.toLowerCase();
      const cs = custs.filter((c) => c.name.toLowerCase().includes(t));
      const ss = sites.filter((x) => `${x.name} ${x.address || ''} ${(x.eanCodes || []).join(' ')}`.toLowerCase().includes(t));
      return (cs.length ? `<div class="grp">Customers</div>${cs.slice(0, MAX).map(custItem).join('')}` : '')
        + (ss.length ? `<div class="grp">Sites</div>${ss.slice(0, MAX).map(siteItem).join('')}` : '')
        || `<p class="none">Nothing matches “${esc(q)}”. Try a customer, a site, a town or an EAN.</p>`;
    }
    const recent = recentIds().map((id) => custs.find((c) => c.id === id)).filter((c) => c && c.id !== cust?.id).slice(0, 4);
    const rest = custs.filter((c) => !recent.includes(c) && c.id !== cust?.id);
    return `${item('all', avatar(null), 'All customers', `${custs.length} customers · ${sites.length} sites`, !cust && !site)}`
      + (recent.length ? `<div class="grp">Recent</div>${recent.map(custItem).join('')}` : '')
      + (rest.length ? `<div class="grp">All customers</div>${rest.slice(0, MAX).map(custItem).join('')}${rest.length > MAX ? `<p class="none">Type to search all ${custs.length} customers.</p>` : ''}` : '');
  };
  const listSites = (q) => {
    const t = (q || '').toLowerCase();
    const hit = sitesHere.filter((x) => !t || `${x.name} ${x.address || ''} ${(x.eanCodes || []).join(' ')}`.toLowerCase().includes(t));
    const byCity = new Map(); hit.forEach((x) => { const c = cityOf(x); if (!byCity.has(c)) byCity.set(c, []); byCity.get(c).push(x); });
    return (t ? '' : item(cust ? `c${cust.id}` : 'all', `<span class="av round site-av" aria-hidden="true"><svg><use href="#u-all"/></svg></span>`, `All ${sitesHere.length} sites`, cust?.name || '', !site))
      + [...byCity].sort(([a], [b]) => a.localeCompare(b)).map(([c, l]) => `<div class="grp">${esc(c)} · ${l.length}</div>${l.slice(0, t ? 50 : MAX).map(siteItem).join('')}${!t && l.length > MAX ? `<p class="none">+ ${l.length - MAX} more — type to find</p>` : ''}`).join('')
      || `<p class="none">No site matches “${esc(q)}”.</p>`;
  };

  const open = (mode = 'main') => {
    const head = mode === 'main'
      ? `<div class="me">${avatar(cust, 'lg')}<b>${esc(cust ? cust.name : 'All customers')}</b><small>${esc(site ? site.name : `All ${sitesHere.length} site${sitesHere.length === 1 ? '' : 's'}`)}</small>
          ${sitesHere.length ? '<button type="button" class="ghost change" id="acctSites">Change site ›</button>' : ''}</div>`
      : `<div class="me row-head"><button type="button" class="ghost back" id="acctBack" aria-label="Back">‹</button><b>${esc(cust ? `${cust.name} — sites` : 'All sites')}</b></div>`;
    pop.innerHTML = `${head}<div class="search"><svg aria-hidden="true"><use href="#i-search"/></svg><input id="acctQ" type="search" autocomplete="off"
        placeholder="${mode === 'main' ? 'Search customers, sites, towns, EAN…' : 'Find a site, town or EAN…'}" aria-label="Search"></div><div class="list" id="acctList"></div>`;
    const input = $('#acctQ'); const list = $('#acctList');
    let act = -1;
    const draw = () => { list.innerHTML = mode === 'main' ? listMain(input.value.trim()) : listSites(input.value.trim()); act = -1; };
    const mark = () => list.querySelectorAll('.it').forEach((b, i) => b.classList.toggle('act', i === act));
    input.oninput = draw;
    input.onkeydown = (e) => {
      const items = list.querySelectorAll('.it');
      if (e.key === 'ArrowDown') { act = Math.min(items.length - 1, act + 1); mark(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { act = Math.max(0, act - 1); mark(); e.preventDefault(); }
      else if (e.key === 'Enter') { (items[act] || items[0])?.click(); e.preventDefault(); }
    };
    list.onclick = (e) => {
      const k = e.target.closest('.it')?.dataset.key; if (!k) return;
      if (k === 'all') go({});
      else if (k[0] === 'c') go({ customer: k.slice(1) });
      else if (k[0] === 's') go({ site: k.slice(1) });
    };
    $('#acctSites')?.addEventListener('click', () => open('sites'));
    $('#acctBack')?.addEventListener('click', () => open('main'));
    draw();
    pop.hidden = false; acct.setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
  };
  acct.onclick = (e) => { e.stopPropagation(); if (pop.hidden) open('main'); else close(); };
  pop.onclick = (e) => e.stopPropagation();
  document.onclick = close;
  document.onkeydown = (e) => {
    if (e.key === 'Escape' && !pop.hidden) { close(); acct.focus(); }
    // "/" anywhere outside a field opens site search, like the search key in other apps.
    if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement?.tagName || '') && !document.body.classList.contains('anon')) { e.preventDefault(); open(sitesHere.length > 1 ? 'sites' : 'main'); }
  };
  close();

  document.querySelectorAll('#nav a').forEach((a) => {
    a.href = link(a.dataset.page);
    a.classList.toggle('on', a.dataset.page === page);
  });
  try { localStorage.setItem('fp.scope', JSON.stringify(sc)); } catch { /* not remembered */ }
}

/** Pages that compare on ONE site's volume ask for a site when the scope is wider. */
async function needSite(title, why) {
  const sc = scopeOf();
  if (sc.site) return false;
  await loadSites();
  const list = sites.filter((x) => !sc.customer || String(x.Customer?.id) === sc.customer);
  view.innerHTML = `<h1>${esc(title)}</h1><div class="card empty pick">${esc(why)} Pick one with the customer menu (top right), or here:
    <ul>${list.map((x) => `<li><a class="chip" href="${link(pageName(), { site: x.id, customer: '' })}">${esc(x.name)}</a></li>`).join('') || '<li class="muted">No sites yet.</li>'}</ul></div>`;
  return true;
}
const utilOr = (dflt = 'electricity') => scopeOf().utility || dflt;
const utilNote = () => (scopeOf().utility ? '' : '<p class="muted small">Showing electricity — pick another utility in the header.</p>');
function bindFilters(extra = {}) {
  const f = $('.filters');
  f?.addEventListener('change', () => setQs({ ...extra, ...Object.fromEntries(new FormData(f)) }));
}

// Categories (Settings → Categories): label + icon per docType, cached per page load.
let catList = null;
async function loadCats(fresh = false) {
  if (!catList || fresh) catList = (await api('categories')).categories;
  return catList;
}
const catOf = (key) => (catList || []).find((c) => c.key === key);
const catIcon = (key) => `<svg class="cat-ico" aria-hidden="true"><use href="#cat-${esc(catOf(key)?.icon || (key ? 'tag' : 'other'))}"/></svg>`;
const catTag = (key) => `<span class="cat">${catIcon(key)}${esc(catOf(key)?.label || KIND_LABEL[key] || key || 'Unclassified')}</span>`;

// ── screens ──
const routes = {
  '': async () => {
    const d = await api(`dashboard?${scopeQs()}`);
    view.innerHTML = `<h1>Overview</h1>
      <div class="grid">
        ${kpi(d.docs, 'documents', link('documents'))}${kpi(d.review, 'need review', link('documents'))}${kpi(d.offers, 'open offers', link('offers'))}
        ${kpi(d.contracts, 'active contracts', link('renewals'))}${kpi(d.differing, 'invoices differ', link('invoices', { status: 'differs' }))}
      </div>
      <h2>Deadlines (${d.obligationDays || 60} days)</h2>${obligationsTable(d.obligations)}
      <h2>Renewal timeframe</h2>${renewalsTable(d.renewals.slice(0, 8))}`;
  },

  documents: async () => {
    const p = qs();
    const [docs, counts] = await Promise.all([api(`documents?${p}`), api(`documents/counts?${scopeQs()}`), loadCats()]);
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    const chipHref = (type) => `#/documents?${new URLSearchParams([...p.entries()].filter(([k]) => k !== 'type').concat(type ? [['type', type]] : []))}`;
    const chips = `<nav class="chips" aria-label="Filter by category">
      <a class="chip ${p.get('type') ? '' : 'on'}" href="${chipHref('')}">All <span class="count">${total}</span></a>
      ${catList.filter((c) => counts[c.key] || c.enabled)
    // Categories that hold documents first (most first), then the empty ones, dimmed.
    .sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0) || a.label.localeCompare(b.label))
    .map((c) => `<a class="chip ${p.get('type') === c.key ? 'on' : ''} ${counts[c.key] ? '' : 'none'}" href="${chipHref(c.key)}" title="${esc(c.description || '')}">${catIcon(c.key)}${esc(c.label)} <span class="count">${counts[c.key] || 0}</span></a>`).join('')}
    </nav>`;
    view.innerHTML = `<h1>Documents</h1>
      <div class="drop" id="drop" role="button" tabindex="0" aria-label="Add documents: drop files here or press Enter to browse">
        <svg class="drop-icon" aria-hidden="true"><use href="#i-upload"/></svg>
        <div class="drop-text"><b class="drop-title">Drop documents here</b> <span class="muted">or click to browse</span>
          <div class="muted small">Contracts, offers, invoices, receipts, nameplate photos — PDF, Word (.docx), JPG, PNG, TXT. Also works by saving into the customer's <b>Inbox</b> folder in Nextcloud.</div></div>
        <input type="file" id="file" multiple accept="${ACCEPT}" hidden>
      </div>
      <ul class="uploads" id="uploads"></ul>
      ${chips}
      <form class="filters"><input type="hidden" name="type" value="${esc(p.get('type') || '')}"><label>Search<input name="q" value="${esc(p.get('q') || '')}" placeholder="Title, supplier, file name"></label></form>
      ${docs.length ? `<div class="wrap"><table><tr><th>Category</th><th>Title</th><th>Date</th><th>Industry</th><th>Customer / site</th><th>Status</th></tr>
      ${docs.map((d) => `<tr><td>${catTag(d.docType)}</td><td><a href="#/document?id=${d.id}">${esc(d.title || d.fileName)}</a></td>
        <td>${esc(d.documentDate || d.createdAt?.slice(0, 10))}</td><td>${esc(d.industry ? utilLabel(d.industry) : '')}</td><td>${esc([d.Customer?.name, d.Site?.name].filter(Boolean).join(' / '))}</td><td>${pill(d.status)}</td></tr>`).join('')}</table></div>`
      : `<div class="card empty">${total ? `No documents match this filter. <a href="${link('documents')}">Show all →</a>` : 'No documents yet — drop the first ones above.'}</div>`}`;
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
          state.innerHTML = `${pill(label, cls)} ${j.docType ? `<a href="#/document?id=${j.id}">${catTag(j.docType)}</a>` : ''}${j.error ? ` <span class="muted" title="${esc(j.error)}">${esc(j.error.length > 70 ? `${j.error.slice(0, 70)}…` : j.error)}</span>` : ''}`;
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
    const [d] = await Promise.all([api(`documents/${qs().get('id')}`), loadCats()]);
    const x = d.extraction || {};
    const cat = catOf(d.docType);
    const custom = (cat?.fields || []).map((f) => [f.label, (x.customFields || []).find((c) => c.key === f.key)?.value]);
    const w = x.works;
    const works = w ? await api(`works-quotes`).then((all) => all.find((q) => q.DocumentId === d.id)).catch(() => null) : null;
    const q = x.equipment;
    const quote = (w || q) ? await api(`quotes/by-document/${d.id}`).catch(() => null) : null;
    const linked = x.contract ? await api('contracts').then((all) => all.find((c) => c.DocumentId === d.id)).catch(() => null) : null;
    view.innerHTML = `<h1>${catIcon(d.docType)} ${esc(d.title || d.fileName)}</h1>
      <p>${catTag(d.docType)} ${pill(d.industry ? utilLabel(d.industry) : '?', '')} ${pill(d.status)} <span class="muted">confidence ${Math.round((d.confidence || 0) * 100)}% · ${esc(d.model || '')}</span></p>
      <p>${esc(d.summary)}</p><p><a href="api/documents/${d.id}/file" target="_blank">Open original</a> · <span class="muted">${esc(d.sourcePath || '')}</span></p>
      ${d.error ? `<p class="failed">${esc(d.error)}</p>` : ''}
      ${(x.warnings || []).length ? `<div class="card"><b>Notes from the reader</b><ul>${x.warnings.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
      ${custom.length ? `<h2>${esc(cat.label)} fields</h2><div class="grid">${custom.map(([l, v]) => kv(l, v ?? '—')).join('')}</div>` : ''}
      ${w ? `<h2>Subcontractor quote</h2>
        <div class="grid">${kv('Subcontractor', w.subcontractor)}${kv('In EMS register', works?.emsSubcontractorId ? 'yes ✓' : 'no — new firm')}${kv('Quoted', w.quotedAt)}${kv('Valid until', w.validUntil)}${kv('Total excl. VAT', eur(w.totalExclVat))}${kv('Warranty', w.warrantyMonths ? `${w.warrantyMonths} months` : '—')}</div>
        <p>${esc(w.scope || '')}</p>
        <div class="wrap"><table><tr><th>Line</th><th class="n">Qty</th><th>Unit</th><th class="n">Unit price</th><th class="n">Amount</th></tr>${(w.lines || []).map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${l.quantity ?? ''}</td><td>${esc(l.unit || '')}</td><td class="n">${l.unitPrice ?? ''}</td><td class="n">${eur(l.amount)}</td></tr>`).join('')}</table></div>` : ''}
      ${q ? `<h2>Equipment quote</h2>
        <div class="grid">${kv('Supplier', q.supplier)}${kv('Quoted', q.quotedAt)}${kv('Valid until', q.validUntil)}${kv('Delivery', q.deliveryDate)}${kv('Installation included', q.includesInstallation == null ? '—' : q.includesInstallation ? 'yes' : 'no')}${kv('Total excl. VAT', eur(q.totalExclVat))}${kv('Warranty', q.warrantyMonths ? `${q.warrantyMonths} months` : '—')}</div>
        <div class="wrap"><table><tr><th>Item</th><th>Brand / model</th><th class="n">Qty</th><th class="n">kW</th><th class="n">kWh</th><th class="n">Unit price</th><th class="n">Amount</th></tr>${(q.items || []).map((l) => `<tr><td>${esc(l.description)}</td><td>${esc([l.brand, l.model].filter(Boolean).join(' '))}</td><td class="n">${l.quantity ?? ''}</td><td class="n">${l.ratedKw ?? ''}</td><td class="n">${l.capacityKwh ?? ''}</td><td class="n">${l.unitPrice ?? ''}</td><td class="n">${eur(l.amount)}</td></tr>`).join('')}</table></div>` : ''}
      ${quote ? quoteReview(quote, d) : ''}
      ${linked ? `<p><a href="#/contract?id=${linked.id}">${esc(linked.kind === 'offer' ? 'Offer' : 'Contract')}: terms, risk and clause review →</a></p>` : ''}
      <details class="excerpt"><summary>All extracted data (JSON)</summary><pre>${esc(JSON.stringify(x, null, 2))}</pre></details>`;
  },

  offers: async () => {
    // Offers are compared for one site: priced on THAT site's measured volume, or quoted for it.
    if (await needSite(isCapex(utilOr()) ? 'Quotes' : 'Offers', 'Offers are compared for one site — choose a site.')) return;
    return offersPage();
  },

  contract: async () => {
    const c = await api(`contracts/${qs().get('id')}`);
    const t = c.terms || {};
    view.innerHTML = `<h1>${esc(c.supplierName)} — ${esc(c.utility)} ${esc(c.kind)}</h1>
      <p>${pill(c.status, '')} ${pill(`risk ${c.riskLevel} ${c.riskScore}`, c.riskLevel)} <span class="muted">${esc(c.Site?.name || 'no site matched')}</span></p>
      ${contractDatesGrid(c)}
      <div class="grid">${kv('Volume', t.contractedVolumeMWh ? `${t.contractedVolumeMWh} MWh` : '—')}${kv('Tolerance', t.volumeTolerancePct != null ? `±${t.volumeTolerancePct}%` : '—')}</div>
      ${emsPanel(c)}
      <h2>Price components</h2><div class="wrap"><table><tr><th>Name</th><th>Kind</th><th>Unit</th><th class="n">Price</th><th>Index</th><th class="n">Coef.</th><th class="n">Adder</th><th>Formula</th></tr>
      ${(t.priceComponents || []).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.kind)}</td><td>${esc(p.unit)}</td><td class="n">${p.unitPrice ?? ''}</td><td>${esc(p.index || '')}</td><td class="n">${p.coefficient ?? ''}</td><td class="n">${p.adder ?? ''}</td><td>${esc(p.formula || '')}</td></tr>`).join('')}</table></div>
      <h2>Risk factors</h2><ul>${(c.riskFactors || []).map((f) => `<li><b>+${f.points}</b> ${esc(f.reason)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
      <h2>Clause review</h2>
      ${(c.clauseRisks || []).length ? `<p class="muted">Every clause the reader found, scored 0–10 for exposure from the customer's side, highest first. The reasoning and the ask are written for a negotiation.</p>
      <div class="wrap"><table><tr><th>Clause</th><th>Article</th><th>Value</th><th>Exposure</th><th>Why it matters</th><th>What to ask</th></tr>
      ${c.clauseRisks.map((cl) => `<tr><td><b>${esc(cl.label)}</b><div class="muted small">${esc(cl.summary)}</div>${cl.excerpt ? `<details class="excerpt"><summary>Text</summary><blockquote>${esc(cl.excerpt)}</blockquote></details>` : ''}</td>
        <td>${esc(cl.article || '—')}</td><td>${esc(cl.value || '—')}</td>
        <td><span class="score ${cl.severity}"><span class="bar"><i style="width:${cl.score * 10}%"></i></span><b>${cl.score}</b></span></td>
        <td>${esc(cl.why)}</td><td>${esc(cl.ask)}</td></tr>`).join('')}</table></div>`
      : '<div class="card empty">No clauses were extracted for this document. Documents read before clause review existed can be re-read by dropping them again.</div>'}
      <h2>Obligations</h2>${obligationsTable(c.Obligations || [])}
      <h2>Key terms</h2><ul>${(t.keyTerms || []).map((k) => `<li>${esc(k)}</li>`).join('')}</ul>
      <p><a href="#/document?id=${c.DocumentId}">Source document</a></p>`;
    const act = async (path, confirmText) => {
      if (confirmText && !confirm(confirmText)) return;
      const btn = $('#emsAct'); btn.disabled = true; btn.textContent = 'Working…';
      const r = await fetch(`api/contracts/${c.id}/${path}`, { method: 'POST', credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (path === 'accept' && j.contractId) { location.hash = `#/contract?id=${j.contractId}`; return; }
      render();
    };
    $('#emsAct')?.addEventListener('click', () => (c.kind === 'offer'
      ? act('accept', `Accept the ${c.supplierName} offer as the new ${c.utility} contract?\n\nThis marks the offer accepted, creates the contract here, and records it in the EMS for this site${c.Site?.emsSiteId ? '' : ' (the site is created in the EMS first)'} — the EMS then prices the site with it from ${c.startDate || 'the start date'}. The previous EMS contract for this utility ends the day before.`)
      : act('push-to-ems', c.emsContractId ? null : `Record this contract in the EMS so it prices the site with it from ${c.startDate || 'the start date'}?`)));
  },

  budget: async () => {
    const p = qs();
    if (await needSite('Budget', 'A budget is kept per site — choose a site.')) return;
    if (isCapex(scopeOf().utility)) return capexPage();
    const b = await api(`budget?${clean({ ...Object.fromEntries(p), utility: utilOr() })}`);
    const T = b.totals;
    const V = b.volumeTotals || { unit: 'MWh', effects: {} };
    const vol = p.get('view') === 'volume';
    const u = V.unit || 'MWh';
    // One unit for the whole page, picked from the largest figure: small sites read in kWh
    // (40 kWh, not "0.0 MWh"); a column never mixes units.
    const peak = Math.max(0, ...b.rows.flatMap((m) => [m.volume.contracted, m.volume.budget, m.volume.actual, m.volume.hedged].map((x) => Math.abs(x || 0))));
    const small = u === 'MWh' && peak > 0 && peak < 10;
    const unitShown = small ? 'kWh' : u;
    const qty = (x) => (x == null ? '—' : `${num(small ? x * 1000 : x, small ? 0 : 1)} ${unitShown}`);
    // "Contracted" when a contract states a volume; otherwise the budgeted volume stands in.
    const refLabel = V.reference === 'budget' ? 'Budgeted' : 'Contracted';
    const refOf = (v) => (v.reference === 'budget' ? v.budget : v.contracted);
    const viewHref = (v) => `#/budget?${new URLSearchParams([...p.entries()].filter(([k]) => k !== 'view').concat(v === 'volume' ? [['view', 'volume']] : []))}`;
    view.innerHTML = `<h1>Budget — ${esc(b.site || '')} ${esc(b.utility)} ${b.year}</h1>${utilNote()}
      <form class="filters"><label>Year<input type="number" name="year" value="${b.year}" style="width:90px"></label>
        <input type="hidden" name="view" value="${vol ? 'volume' : ''}">
        <span class="seg" role="tablist" aria-label="Compare in"><a href="${viewHref('eur')}" class="${vol ? '' : 'on'}" role="tab" aria-selected="${!vol}">€ amount</a><a href="${viewHref('volume')}" class="${vol ? 'on' : ''}" role="tab" aria-selected="${vol}">Volume (${unitShown})</a></span></form>
      ${vol
    ? `${V.reference ? '' : '<div class="card empty">No contract for this site states a volume, and no budget is set — so there is nothing to compare usage against yet. Actual and hedged volumes are shown below.</div>'}
      <div class="grid">${kpi(qty(V.reference === 'budget' ? V.budget : V.contracted), `${refLabel.toLowerCase()} volume YTD`)}${kpi(qty(V.actual), 'actual volume YTD')}${kpi(qty(V.hedged), 'hedged volume YTD')}${kpi(qty(V.variance), `difference vs ${refLabel.toLowerCase()}`)}</div>
      <div class="card"><canvas id="bud"></canvas></div>
      <h2>Difference explained (YTD)</h2><div class="grid">${kpi(qty(V.effects.weather), 'weather')}${kpi(qty(V.effects.usage), 'usage')}</div>
      <h2>Monthly</h2><div class="wrap"><table><tr><th>Month</th><th class="n">${refLabel}</th><th class="n">Actual</th><th>Source</th><th class="n">Hedged</th><th class="n">Difference</th><th>Why</th></tr>
      ${b.rows.map((m) => `<tr><td>${m.month}</td><td class="n">${qty(refOf(m.volume))}</td><td class="n">${qty(m.volume.actual)}</td><td>${esc(m.actualSource || '')}</td><td class="n">${qty(m.volume.hedged)}</td><td class="n">${qty(m.volume.variance)}</td><td>${m.volume.explanation.map(esc).join('<br>')}</td></tr>`).join('')}</table></div>`
    : `${T.hasBudget ? '' : '<div class="card empty">No budget is set for this site and year, so there is no variance to explain — the figures below are what was actually billed and advanced.</div>'}
      <div class="grid">${kpi(eur(T.budget), 'budget YTD')}${kpi(eur(T.advance), 'advances YTD')}${kpi(eur(T.actual), 'actual YTD')}${kpi(eur(T.variance), 'variance vs budget')}${T.advanceGap == null ? kpi(eur(T.plannedYear), `planned for ${b.year}`) : kpi(eur(T.advanceGap), T.advanceGap >= 0 ? 'refund expected' : 'top-up expected')}</div>
      <div class="card"><canvas id="bud"></canvas></div>
      <h2>Variance explained (YTD)</h2><div class="grid">${kpi(eur(T.effects.weather), 'weather')}${kpi(eur(T.effects.usage), 'usage')}${kpi(eur(T.effects.market), 'market (open position)')}${kpi(eur(T.effects.hedge), 'hedge vs budget')}</div>
      <h2>Monthly</h2><div class="wrap"><table><tr><th>Month</th><th class="n">Budget</th><th class="n">Advance</th><th class="n">Actual</th><th>Source</th><th class="n">Hedged</th><th class="n">Variance</th><th>Why</th></tr>
      ${b.rows.map((m) => `<tr><td>${m.month}</td><td class="n">${eur(m.budget)}</td><td class="n">${eur(m.advance)}</td><td class="n">${eur(m.actual)}</td><td>${esc(m.actualSource || '')}</td><td class="n">${Math.round(m.hedged.share * 100)}%</td><td class="n">${eur(m.variance)}</td><td>${m.explanation.map(esc).join('<br>')}</td></tr>`).join('')}</table></div>`}`;
    bindFilters();
    chart('bud', { type: 'bar', data: { labels: b.rows.map((m) => m.month), datasets: vol
      ? [{ label: refLabel, data: b.rows.map((m) => refOf(m.volume)) }, { label: 'Actual', data: b.rows.map((m) => m.volume.actual) }, { label: 'Hedged', data: b.rows.map((m) => m.volume.hedged) }].map((d) => ({ ...d, data: d.data.map((x) => (x == null ? null : small ? x * 1000 : x)) }))
      : [{ label: 'Budget', data: b.rows.map((m) => m.budget) }, { label: 'Advance', data: b.rows.map((m) => m.advance) }, { label: 'Actual', data: b.rows.map((m) => m.actual) }],
    }, options: { scales: { y: { title: { display: true, text: vol ? unitShown : '€' } } } } });
  },

  invoices: async () => {
    const p = qs();
    const [list, counts] = await Promise.all([api(`invoices?${p}`), api(`invoices/counts?${scopeQs()}`)]);
    const total = Object.values(counts).reduce((a, n) => a + n, 0);
    const STATUS = [['differs', 'Differs'], ['ok', 'Matches'], ['unverified', 'No EMS data'], ['pending', 'Not yet checked']];
    const st = p.get('status') || '';
    view.innerHTML = `<h1>Invoice verification</h1>
      <nav class="chips" aria-label="Filter by result">
        <a class="chip ${st ? '' : 'on'}" href="${link('invoices')}">All <span class="count">${total}</span></a>
        ${STATUS.map(([k, label]) => `<a class="chip ${st === k ? 'on' : ''} ${counts[k] ? '' : 'none'}" href="${link('invoices', { status: k })}">${esc(label)} <span class="count">${counts[k] || 0}</span></a>`).join('')}
      </nav>
      ${list.length ? `<div class="wrap"><table><tr><th>Number</th><th>Supplier</th><th>Site</th><th>Period</th><th class="n">Excl. VAT</th><th>Result</th><th class="n">Impact</th></tr>
      ${list.map((i) => `<tr data-about="${esc(i.supplierName || '')}"><td><a href="#/invoice?id=${i.id}">${esc(i.number)}</a></td><td>${esc(i.supplierName)}</td><td>${esc(i.Site?.name || '')}</td><td>${esc(i.periodStart)} → ${esc(i.periodEnd)}</td>
        <td class="n">${eur(i.totalExclVat)}</td><td>${pill(i.verificationStatus)}</td><td class="n">${eur(i.verification?.impact)}</td></tr>`).join('')}</table></div>`
      : `<div class="card empty">${total ? `No invoices with this result. <a href="${link('invoices')}">Show all →</a>` : 'No invoices in this scope yet.'}</div>`}`;
  },

  invoice: async () => {
    const id = qs().get('id');
    const i = await api(`invoices/${id}`);
    const v = i.verification || { lines: [], findings: [] };
    view.innerHTML = `<h1>Invoice ${esc(i.number)} — ${esc(i.supplierName)}</h1>
      <p>${pill(i.verificationStatus)} ${esc(v.summary || '')}</p>
      <p><button id="reverify" class="ghost">Re-verify against EMS</button> <button id="dispute">Open dispute</button> <a href="#/document?id=${i.DocumentId}">Source document</a></p>
      ${v.counts ? `<div class="grid">${kpi(v.lines.length, 'lines')}${kpi(v.counts.ok || 0, 'match')}${kpi(v.counts.differs || 0, 'differ')}${kpi(v.counts.not_checked || 0, 'regulated (not checked)')}${kpi(eur(v.impact), 'estimated impact')}</div>` : ''}
      <h2>Line by line: billed vs. expected</h2>
      <p class="toolbar"><label class="check inline"><input type="checkbox" id="onlyDiff"><span>Only lines that differ</span></label></p>
      <div class="wrap"><table id="lines"><tr><th>#</th><th>Line</th><th class="n">Billed qty</th><th class="n">Expected qty</th><th class="n">Billed price</th><th class="n">Expected price</th><th class="n">Billed</th><th class="n">Expected</th><th class="n">Δ</th><th>Check</th></tr>
      ${(v.lines || []).map((l) => `<tr class="row-${l.status}" data-status="${l.status}"><td>${l.index + 1}</td>
        <td>${esc(l.description)}<div class="muted small">${esc(l.category)}${l.expected?.basis ? ` · ${esc(l.expected.basis)}` : ''}</div></td>
        <td class="n">${l.quantity ?? ''} ${esc(l.unit || '')}</td><td class="n exp">${l.expected?.quantity ?? '—'}</td>
        <td class="n">${l.unitPrice ?? ''}</td><td class="n exp">${l.expected?.unitPrice ?? '—'}</td>
        <td class="n">${eur(l.amount)}</td><td class="n exp">${eur(l.expected?.amount)}</td><td class="n">${l.delta != null && Math.abs(l.delta) >= 0.01 ? eur(l.delta) : ''}</td>
        <td>${l.issues.length ? l.issues.map((x) => `<div class="differs">${esc(x.message)}${x.delta != null ? ` (${eur(x.delta)})` : ''}</div>`).join('') : pill({ ok: 'ok', not_checked: 'regulated', unverified: 'no EMS data' }[l.status] || l.status, l.status === 'ok' ? 'ok' : 'info')}</td></tr>`).join('')}</table></div>
      ${v.findings?.length ? `<h2>Other findings</h2><ul>${v.findings.map((f) => `<li class="differs">${esc(f.message)}${f.delta != null ? ` (${eur(f.delta)})` : ''}</li>`).join('')}</ul>` : ''}
      <p class="muted">EMS coverage of the period: ${v.context?.measuredCoverage != null ? `${Math.round(v.context.measuredCoverage * 100)}%` : 'n/a'}.</p>`;
    $('#onlyDiff').onchange = (e) => $('#lines').querySelectorAll('tr[data-status]').forEach((tr) => { tr.hidden = e.target.checked && tr.dataset.status !== 'differs'; });
    $('#reverify').onclick = async () => { await api(`invoices/${id}/verify`, { method: 'POST' }); render(); };
    $('#dispute').onclick = async () => { const notes = prompt('Dispute note for the supplier'); if (notes != null) { await api(`invoices/${id}/dispute`, { method: 'POST', body: JSON.stringify({ notes }) }); render(); } };
  },

  renewals: async () => {
    const [r, o] = await Promise.all([api(`renewals?${scopeQs()}`), api(`obligations?days=365&${scopeQs()}`)]);
    const ahead = r.horizonMonths ? `${r.horizonMonths} months` : `${r.horizonDays} days`;
    view.innerHTML = `<h1>Renewal timeframe</h1>
      <p class="muted">Contracts ending in the next ${ahead}, most urgent notice deadline first. End and notice dates are calculated from the contract: its end date or its term, tacit renewals, and the notice period. Change the horizon in <a href="#/settings">Settings</a>.</p>
      ${renewalsTable(r.rows)}
      ${r.withoutEndDate.length ? `<h2>No end date found</h2><p class="muted">These contracts state neither an end date nor a term, so no deadline can be calculated. Open one to check the document.</p><ul>${r.withoutEndDate.map((x) => `<li><a href="#/contract?id=${x.id}">${esc(x.supplier || 'Contract ' + x.id)}</a> <span class="muted">${esc(x.utility || '')}</span></li>`).join('')}</ul>` : ''}
      <h2>All open obligations (12 months)</h2>${obligationsTable(o)}`;
    view.querySelectorAll('[data-done]').forEach((b) => (b.onclick = async () => { await api(`obligations/${b.dataset.done}/done`, { method: 'POST' }); render(); }));
  },

  suppliers: async () => {
    const s = await api(`suppliers?${scopeQs()}`);
    view.innerHTML = `<h1>Supplier performance</h1><div class="wrap"><table><tr><th>Supplier</th><th class="n">Score</th><th class="n">Invoice accuracy</th><th class="n">Verified</th><th class="n">Over-billed</th><th class="n">On time</th><th class="n">Disputes</th><th class="n">Response (days)</th></tr>
      ${s.map((x) => `<tr data-about="${esc(x.supplier)}"><td>${esc(x.supplier)}</td><td class="n"><b>${x.score ?? '—'}</b></td><td class="n">${x.metrics.invoiceAccuracy ?? '—'}%</td><td class="n">${x.metrics.invoicesVerified}</td><td class="n">${eur(x.metrics.overbilledEur)}</td><td class="n">${x.metrics.timeliness ?? '—'}%</td><td class="n">${x.metrics.disputes}</td><td class="n">${x.metrics.avgResponseDays ?? '—'}</td></tr>`).join('')}</table></div>`;
  },

  recommendations: async () => {
    // Advice moved onto each page (Offers, Budget, Invoices, Renewals, Suppliers, a contract).
    location.replace(`#/offers?${qs()}`); return;
    // eslint-disable-next-line no-unreachable
    const p = qs();
    if (await needSite('Procurement advice', 'Advice is worked out per site — choose a site.')) return;
    const r = await api(`recommendations?${clean({ ...Object.fromEntries(p), utility: utilOr() })}`);
    view.innerHTML = `<h1>Procurement advice</h1>${utilNote()}
      <p class="muted">Expected volume after planned investments: ${num(r.futureAnnualMWh, 0)} MWh/yr · generated ${esc(r.generatedAt.slice(0, 16).replace('T', ' '))}</p>
      ${r.recommendations.map((x) => `<div class="card" style="margin-bottom:10px">${pill(x.priority)} <b>${esc(x.action)}</b><br>${esc(x.why)}</div>`).join('') || '<p class="muted">No recommendations.</p>'}`;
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
    const deadlines = await api('settings/deadlines');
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

      ${deadlineBlock(deadlines, isAdmin)}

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

    wireDeadlines();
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
      await adminCategories(meNow.allRoles);
      await adminSources();
    }
  },
};

// ── Works & equipment: quotes and investment budget ──
const canBuy = () => (me?.roles || []).some((r) => r === 'procurement' || r === 'admin');
const canBudget = () => (me?.roles || []).some((r) => r === 'procurement' || r === 'finance' || r === 'admin');
function clauseTable(list) {
  if (!list?.length) return '<p class="muted">No clauses were found in this document.</p>';
  return `<p class="muted">Every clause the reader found, scored 0–10 for exposure from the customer's side, highest first.</p>
    <div class="wrap"><table><tr><th>Clause</th><th>Article</th><th>Value</th><th>Exposure</th><th>Why it matters</th><th>What to ask</th></tr>
    ${list.map((cl) => `<tr><td><b>${esc(cl.label)}</b><div class="muted small">${esc(cl.summary || '')}</div>${cl.excerpt ? `<details class="excerpt"><summary>Text</summary><blockquote>${esc(cl.excerpt)}</blockquote></details>` : ''}</td>
      <td>${esc(cl.article || '—')}</td><td>${esc(cl.value || '—')}</td>
      <td><span class="score ${cl.severity}"><span class="bar"><i style="width:${cl.score * 10}%"></i></span><b>${cl.score}</b></span></td>
      <td>${esc(cl.why)}</td><td>${esc(cl.ask)}</td></tr>`).join('')}</table></div>`;
}
const riskList = (r) => `<ul>${(r.factors || []).map((f) => `<li><b>+${f.points}</b> ${esc(f.reason)}</li>`).join('') || '<li class="muted">Nothing stands out.</li>'}</ul>`;
function quoteReview(q, d) {
  const cmp = `#/offers?${clean({ site: d.SiteId || '', utility: q.area })}`;
  return `<h2>Risk ${pill(`${q.risk.level} ${q.risk.score}`, q.risk.level)} ${pill(q.status, q.status === 'accepted' ? 'low' : '')}</h2>
    ${riskList(q.risk)}
    <p><a href="${cmp}">Compare with the other ${esc(utilLabel(q.area))} quotes for this site →</a>
      ${canBuy() ? ` · ${q.status === 'accepted' ? `<button class="ghost" data-quote="${q.type}/${q.id}/reopen">Undo accept</button>` : `<button data-quote="${q.type}/${q.id}/accept">Accept this quote</button> <button class="ghost" data-quote="${q.type}/${q.id}/decline">Decline</button>`}` : ''}</p>
    <h2>Clause review</h2>${clauseTable(q.risk.clauseRisks)}`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-quote]'); if (!b) return;
  const [type, id, action] = b.dataset.quote.split('/');
  if (action === 'accept' && !confirm('Accept this quote? It counts as committed in the investment budget.')) return;
  await api(`quotes/${type}/${id}/${action}`, { method: 'POST' }); render();
});

async function capexPage() {
  const p = qs(); const area = scopeOf().utility;
  const b = await api(`capex?${clean({ ...Object.fromEntries(p), utility: area })}`);
  const label = utilLabel(area);
  const years = [...new Set([...b.years, b.year, new Date().getFullYear(), new Date().getFullYear() + 1])].sort();
  const quotesHref = link('offers');
  view.innerHTML = `<h1>Investment budget — ${esc(b.site || '')} ${esc(label)} ${b.year}</h1>
    <p class="muted">One amount for the year, set against the quotes received, the quote you accept and what is invoiced.</p>
    <form class="filters"><label>Year<select name="year">${years.map((y) => `<option ${y === b.year ? 'selected' : ''}>${y}</option>`).join('')}</select></label></form>
    ${b.budget == null ? `<div class="card empty">No investment budget for ${esc(label.toLowerCase())} in ${b.year} yet.${canBudget() ? ' Set it below.' : ''}</div>` : ''}
    <div class="grid">${kpi(eur(b.budget), 'budget')}${kpi(eur(b.quotes.lowest), 'lowest quote')}${kpi(eur(b.quotes.highest), 'highest quote')}${kpi(eur(b.committed || null), 'accepted')}${kpi(eur(b.invoiced || null), 'invoiced')}${kpi(eur(b.remaining), b.remainingBasis === 'accepted' ? 'left after the accepted quote' : b.remainingBasis === 'cheapest' ? 'left after the cheapest quote' : 'left')}</div>
    ${b.rows.length ? `<div class="card"><canvas id="capex"></canvas></div>
    <h2>Quotes against the budget</h2><div class="wrap"><table><tr><th>Supplier</th><th class="n">Total excl. VAT</th><th class="n">vs budget</th><th>Risk</th><th>Status</th><th></th></tr>
    ${b.rows.map((o) => `<tr data-about="${esc(o.supplier || '')}"><td><a href="#/document?id=${o.DocumentId}">${esc(o.supplier || '?')}</a></td><td class="n">${eur(o.total)}</td>
      <td class="n">${o.vsBudget == null ? '—' : pill(`${o.vsBudget > 0 ? '+' : ''}${eur(o.vsBudget)}`, o.vsBudget > 0 ? 'high' : 'low')}</td><td>${pill(`${o.risk.level} ${o.risk.score}`, o.risk.level)}</td>
      <td>${pill(o.status, o.status === 'accepted' ? 'low' : '')}</td><td class="n">${canBuy() && o.status !== 'accepted' ? `<button class="ghost" data-quote="${o.type}/${o.id}/accept">Accept</button>` : ''}</td></tr>`).join('')}</table></div>
    <p><a href="${quotesHref}">Compare these quotes on price, terms and risk →</a></p>`
    : `<p class="muted">No quotes yet for this site. They appear here as soon as one is read.</p>`}
    ${b.invoices.length ? `<h2>Invoiced</h2><div class="wrap"><table><tr><th>Invoice</th><th>Supplier</th><th>Date</th><th class="n">Amount excl. VAT</th></tr>${b.invoices.map((i) => `<tr><td><a href="#/invoice?id=${i.id}">${esc(i.number || i.id)}</a></td><td>${esc(i.supplier || '')}</td><td>${esc(i.issuedAt || '')}</td><td class="n">${eur(i.total)}</td></tr>`).join('')}</table></div>` : ''}
    ${canBudget() ? `<h2>Set the budget</h2><form id="capexForm" class="toolbar"><label>${esc(label)} budget ${b.year} (excl. VAT) <input name="amount" type="number" min="0" step="100" value="${b.budget ?? ''}" style="width:9em" required></label> <label>Note <input name="note" value="${esc(b.note || '')}" style="width:18em"></label> <button>Save</button> <span class="muted" id="capexSaved"></span></form>` : ''}`;
  bindFilters();
  const site = Number(scopeOf().site);
  const f = $('#capexForm');
  if (f) f.onsubmit = async (e) => { e.preventDefault();
    try { await api('capex', { method: 'PUT', body: JSON.stringify({ siteId: site, area, year: b.year, amount: Number(f.amount.value), note: f.note.value }) }); render(); }
    catch (err) { $('#capexSaved').textContent = err.message; } };
  if (b.rows.length) chart('capex', { type: 'bar', data: { labels: b.rows.map((o) => o.supplier || '?'), datasets: [
    { label: 'Quote (excl. VAT)', data: b.rows.map((o) => o.total) },
    ...(b.budget != null ? [{ type: 'line', label: 'Budget', data: b.rows.map(() => b.budget), pointRadius: 0, borderDash: [6, 4] }] : []),
  ] }, options: { scales: { y: { beginAtZero: true, title: { display: true, text: '€' } } } } });
}

// ── Offers: Vendors · Price evolution · Price vs risk (docs/design/advice-offers-proposals.html, round 2) ──
const OFFER_VIEWS = [['vendors', 'Vendors'], ['evolution', 'Price evolution'], ['matrix', 'Price vs risk']];
const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
const DAY_MS = 864e5;

async function offersPage() {
  const p = qs(); const area = utilOr(); const capex = isCapex(area);
  const v = OFFER_VIEWS.some(([k]) => k === p.get('view')) ? p.get('view') : 'vendors';
  const o = await api(`offers/overview?${clean({ ...scopeOf(), utility: area, wPrice: p.get('wPrice'), wRisk: p.get('wRisk'), wService: p.get('wService') })}`);
  const suppliers = [...new Set([...o.rows.map((r) => r.supplier), ...o.history.map((h) => h.supplier)])];
  const color = (s) => SERIES[suppliers.indexOf(s) % SERIES.length];
  const fmt = (x) => (x == null ? '—' : o.unit === '€/MWh' ? Number(x).toFixed(2) : Math.round(x).toLocaleString('nl-BE'));
  const unitShown = o.unit === '€' ? '€ excl. VAT' : o.unit;
  // One scale for every chart on the page, so columns compare at a glance.
  const vals = [...o.history.map((h) => h.value), ...(o.market?.points || []).map((m) => m.value), ...o.rows.map((r) => r.price)].filter((x) => x != null);
  const vmin = Math.min(...vals), vmax = Math.max(...vals); const pad = (vmax - vmin || vmax * 0.1 || 1) * 0.12;
  const dates = [...o.history.map((h) => h.date), ...(o.market?.points || []).map((m) => m.date)].map((d) => Date.parse(d));
  const S = { lo: vmin - pad, hi: vmax + pad, t0: Math.min(...dates) - 12 * DAY_MS, t1: Math.max(...dates, Date.now()) + 6 * DAY_MS };
  // The market on a date, interpolated; null outside the period it covers (a flat line there would mislead).
  const marketAt = (d) => {
    const pts = o.market?.points || []; const t = Date.parse(d);
    if (!pts.length || t < Date.parse(pts[0].date) - 20 * DAY_MS || t > Date.parse(pts.at(-1).date) + 45 * DAY_MS) return null;
    let prev = pts[0];
    for (const m of pts) { if (Date.parse(m.date) >= t) { const a = Date.parse(prev.date), b = Date.parse(m.date); return b === a ? m.value : prev.value + (m.value - prev.value) * Math.max(0, (t - a) / (b - a)); } prev = m; }
    return prev.value;
  };

  const title = `${capex ? 'Quotes' : 'Offers'} — ${utilLabel(area)}`;
  const intro = capex
    ? `${o.rows.length} quote${o.rows.length === 1 ? '' : 's'} for this site, in ${esc(o.unitNote)}. ${o.budget != null ? `Investment budget ${o.year}: <b>${eur(o.budget)}</b> (<a href="${link('budget', { year: o.year })}">budget</a>).` : `No investment budget yet — <a href="${link('budget')}">set one</a>.`}`
    : `${o.rows.length} supplier${o.rows.length === 1 ? '' : 's'}, latest offer each, priced on ${num(o.assumptions?.volumeMWhPerYear, 0)} MWh/yr measured by the EMS.`;
  view.innerHTML = `<h1>${esc(title)}</h1><p class="muted">${intro}</p>
    <nav class="segtabs" aria-label="View">${OFFER_VIEWS.map(([k, l]) => `<a href="${link('offers', { view: k })}" class="${k === v ? 'on' : ''}" ${k === v ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
    <div id="offerView"></div>`;
  const box = $('#offerView');
  if (!o.rows.length && !o.history.length) { box.innerHTML = `<div class="card empty">No ${capex ? 'quotes' : 'offers'} for ${esc(utilLabel(area).toLowerCase())} yet. Drop one in the customer's folder and it appears here.</div>`; return; }

  // A line chart on the page's shared scale. compact = the small chart in a vendor column.
  const lineChart = (series, { W = 760, H = 270, compact = false, labels = true } = {}) => {
    const L = compact ? 34 : 56, R = compact ? 6 : 20, T = compact ? 8 : 18, B = compact ? 18 : 30;
    const x = (d) => L + ((Date.parse(d) - S.t0) / (S.t1 - S.t0)) * (W - L - R);
    const y = (val) => T + (1 - (val - S.lo) / (S.hi - S.lo)) * (H - T - B);
    const fs = compact ? 9 : 11;
    const ticks = [0, 1, 2, 3].map((i) => S.lo + ((i + 0.5) / 4) * (S.hi - S.lo));
    const months = []; for (let d = new Date(S.t0); +d <= S.t1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) { const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); if (+m >= S.t0) months.push(m); }
    const step = Math.ceil(months.length / (compact ? 3 : 8));
    let svg = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${L - 4}" y="${y(t) + 3}" text-anchor="end" font-size="${fs}" fill="var(--muted)">${Math.round(t).toLocaleString('nl-BE')}</text>`).join('');
    svg += months.filter((_, i) => i % step === 0).map((m) => `<text x="${x(m)}" y="${H - (compact ? 4 : 8)}" text-anchor="middle" font-size="${fs}" fill="var(--muted)">${m.toLocaleString('en-GB', { month: 'short' })}</text>`).join('');
    if (o.market?.points?.length) svg += `<polyline fill="none" stroke="var(--muted)" stroke-dasharray="5 4" stroke-width="${compact ? 1.4 : 2}" points="${o.market.points.map((m) => `${x(m.date)},${y(m.value)}`).join(' ')}"/>`;
    for (const s of series) {
      const pts = s.points;
      if (pts.length > 1) svg += `<polyline fill="none" stroke="${s.color}" stroke-width="${compact ? 2 : 2.2}" points="${pts.map((h) => `${x(h.date)},${y(h.value)}`).join(' ')}"/>`;
      svg += pts.map((h) => `<a href="${h.href}"><circle cx="${x(h.date)}" cy="${y(h.value)}" r="${compact ? 3.6 : 5.5}" fill="${h.thisSite ? s.color : 'var(--card)'}" stroke="${s.color}" stroke-width="2"><title>${esc(s.name)} · ${h.date} · ${fmt(h.value)} ${o.unit}${h.site ? ` · ${h.site}` : ''}</title></circle></a>`).join('');
      if (labels && !compact && pts.length) { const last = pts.at(-1); svg += `<text x="${x(last.date) + 8}" y="${y(last.value) + 4}" font-size="11" font-weight="700" fill="${s.color}">${esc(s.name.split(' ')[0])}</text>`; }
    }
    if (labels && !compact && o.market?.points?.length) { const m = o.market.points.at(-1); svg += `<text x="${x(m.date) - 6}" y="${y(m.value) + 16}" text-anchor="end" font-size="11" fill="var(--muted)">${esc(o.market.label)}</text>`; }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(unitShown)} over time" class="lc">${svg}</svg>`;
  };
  const histOf = (s) => o.history.filter((h) => h.supplier === s);

  if (v === 'vendors') {
    const rows = [...o.rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    const cheapest = o.cheapest && o.cheapest.id !== o.best?.id ? rows.find((r) => r.id === o.cheapest.id) : null;
    box.innerHTML = `<p class="muted small">One column per supplier, best first. Each chart shows that supplier's ${capex ? 'quotes' : 'offers'} over time (${esc(o.unitNote)}); filled dots are this site, open dots other sites. ${o.market ? `Dashed: ${esc(o.market.label)}.` : ''}</p>
      <div class="vcols">${rows.map((r, i) => {
        const h = histOf(r.supplier); const first = h[0]?.value; const d = h.length > 1 ? r.price - first : null; const mAt = o.market && r.offeredAt ? marketAt(r.offeredAt) : null; const vm = mAt != null && r.price != null ? r.price - mAt : null;
        return `<article class="vcol ${i === 0 ? 'best' : ''}" data-about="${esc(r.supplier)}">
          <div class="vhead">${i === 0 ? pill('best overall', 'low') : pill(`#${i + 1}`, 'muted')}${r.id === cheapest?.id ? ` ${pill('cheapest', 'medium')}` : ''}${r.expired ? ` ${pill('expired', 'muted')}` : ''}${r.status === 'accepted' ? ` ${pill('accepted', 'low')}` : ''}</div>
          <h3><a href="${r.href}">${esc(r.supplier)}</a></h3>
          <div class="vprice">${fmt(r.price)}<span> ${esc(unitShown)}</span></div>
          ${lineChart([{ name: r.supplier, color: color(r.supplier), points: h }], { W: 240, H: 112, compact: true })}
          <dl>
            <div><dt>${capex ? 'Since first quote' : 'Since first offer'}</dt><dd class="${d == null ? '' : d < 0 ? 'down' : d > 0 ? 'up' : ''}">${d == null ? 'first one' : `${d > 0 ? '+' : ''}${fmt(d)}`}</dd></div>
            ${o.market ? `<div><dt>vs market then</dt><dd>${vm == null ? '—' : `${vm > 0 ? '+' : ''}${fmt(vm)}`}</dd></div>` : ''}
            <div><dt>${esc(r.amountLabel)}</dt><dd>${eur(r.amount)}</dd></div>
            <div><dt>Risk</dt><dd>${pill(`${r.risk.level} ${r.risk.score}`, r.risk.level)}</dd></div>
            ${r.facts.map(([k, val]) => `<div><dt>${esc(k)}</dt><dd>${esc(val)}</dd></div>`).join('')}
          </dl></article>`; }).join('')}</div>
      <details class="alldetails"><summary>All details: ranking${capex ? '' : ' and weights'}</summary>
        ${capex ? '' : `<form class="filters"><label>Weight price<input type="number" step="0.05" name="wPrice" value="${esc(p.get('wPrice') || '')}" placeholder="0.60" style="width:80px"></label><label>risk<input type="number" step="0.05" name="wRisk" value="${esc(p.get('wRisk') || '')}" placeholder="0.25" style="width:80px"></label><label>service<input type="number" step="0.05" name="wService" value="${esc(p.get('wService') || '')}" placeholder="0.15" style="width:80px"></label></form>`}
        <div class="wrap"><table><tr><th>Supplier</th><th>${capex ? 'Quoted' : 'Offered'}</th><th class="n">${esc(unitShown)}</th><th class="n">${esc(rows[0]?.amountLabel || '')}</th><th>Risk</th><th class="n">Score</th></tr>
        ${rows.map((r) => `<tr data-about="${esc(r.supplier)}"><td><a href="${r.href}">${esc(r.supplier)}</a></td><td>${esc(r.offeredAt || '')}</td><td class="n">${fmt(r.price)}</td><td class="n">${eur(r.amount)}</td><td>${pill(`${r.risk.level} ${r.risk.score}`, r.risk.level)}</td><td class="n"><b>${r.score ?? '—'}</b></td></tr>`).join('')}</table></div>
        ${o.spread ? `<p class="muted small">${eur(o.spread)} between the cheapest and the dearest.</p>` : ''}</details>`;
    bindFilters({ view: 'vendors' });
  }

  if (v === 'evolution') {
    const series = suppliers.filter((s) => histOf(s).length).map((s) => ({ name: s, color: color(s), points: histOf(s) }));
    const table = series.map((s) => {
      const diffs = o.market ? s.points.map((h) => { const m = marketAt(h.date); return m == null ? null : h.value - m; }).filter((x) => x != null) : [];
      const avg = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
      const first = s.points[0], last = s.points.at(-1);
      const m0 = o.market ? marketAt(first.date) : null; const m1 = o.market ? marketAt(last.date) : null;
      const moved = s.points.length > 1 ? (o.market ? (m0 != null && m1 != null ? (last.value - first.value) - (m1 - m0) : null) : last.value - first.value) : null;
      const tol = (S.hi - S.lo) * 0.04;
      const reads = moved == null ? pill(s.points.length > 1 ? 'no market data then' : 'one so far', 'muted') : moved < -tol ? pill('getting sharper', 'low') : moved > tol ? pill(o.market ? 'rising faster than the market' : 'getting dearer', 'high') : pill(o.market ? 'follows the market' : 'steady', 'muted');
      return `<tr data-about="${esc(s.name)}"><td><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</td><td class="n">${s.points.length}</td><td class="n">${s.points.filter((h) => h.thisSite).length}</td>
        ${o.market ? `<td class="n">${avg == null ? '—' : `${avg > 0 ? '+' : ''}${fmt(avg)}`}</td>` : ''}<td class="n">${moved == null ? '—' : `${moved > 0 ? '+' : ''}${fmt(moved)}`}</td><td>${reads}</td></tr>`;
    }).join('');
    box.innerHTML = `<p class="muted small">Every ${capex ? 'quote' : 'offer'} for ${esc(utilLabel(area).toLowerCase())}, all customers (${esc(o.unitNote)}). Filled dots: this site. ${o.market ? `Dashed: ${esc(o.market.label)}${o.market.source === 'offers' ? ' — no market index for this area, so the middle of all quotes stands in' : ''}.` : ''}</p>
      <div class="card chartcard">${lineChart(series)}<div class="legend">${series.map((s) => `<span data-about="${esc(s.name)}"><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}${o.market ? `<span><i class="dash"></i>${esc(o.market.label)}</span>` : ''}</div></div>
      <div class="wrap"><table><tr><th>Vendor</th><th class="n">${capex ? 'Quotes' : 'Offers'}</th><th class="n">This site</th>${o.market ? '<th class="n">Avg. above market</th>' : ''}<th class="n">${o.market ? 'Moved vs market' : 'Moved'}</th><th>Reads as</th></tr>${table}</table></div>`;
  }

  if (v === 'matrix') {
    const keys = Object.keys(o.metrics);
    const mx = keys.includes(p.get('mx')) ? p.get('mx') : 'price'; const my = keys.includes(p.get('my')) ? p.get('my') : 'risk';
    const lowBetter = (k) => o.metrics[k][1] === 'low';
    const pts = o.rows.filter((r) => r.metrics[mx] != null && r.metrics[my] != null).map((r) => ({ r, x: r.metrics[mx], y: r.metrics[my] }));
    const missing = o.rows.filter((r) => r.metrics[mx] == null || r.metrics[my] == null);
    const atLeast = (k, a, b) => (lowBetter(k) ? a <= b : a >= b); const strictly = (k, a, b) => (lowBetter(k) ? a < b : a > b);
    for (const q of pts) q.dom = pts.some((z) => z !== q && atLeast(mx, z.x, q.x) && atLeast(my, z.y, q.y) && (strictly(mx, z.x, q.x) || strictly(my, z.y, q.y)));
    const W = 720, H = 360, L = 70, R = 28, T = 22, B = 50;
    const span = (a) => { const lo = Math.min(...a), hi = Math.max(...a); const pd = (hi - lo || Math.abs(hi) || 1) * 0.2; return [lo >= 0 ? Math.max(0, lo - pd) : lo - pd, hi + pd]; };
    const [x0, x1] = pts.length ? span(pts.map((q) => q.x)) : [0, 1]; const [y0, y1] = pts.length ? span(pts.map((q) => q.y)) : [0, 1];
    const sx = (val) => L + ((val - x0) / (x1 - x0)) * (W - L - R); const sy = (val) => T + (1 - (val - y0) / (y1 - y0)) * (H - T - B);
    const tick = (val) => (Math.abs(val) >= 1000 ? Math.round(val).toLocaleString('nl-BE') : Math.abs(val) >= 10 ? Math.round(val) : val.toFixed(1));
    const qx = lowBetter(mx) ? L : (L + W - R) / 2; const qy = lowBetter(my) ? (T + H - B) / 2 : T;
    const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.metrics[mx][0])} against ${esc(o.metrics[my][0])}" class="lc">
      <rect x="${qx}" y="${qy}" width="${(W - L - R) / 2}" height="${(H - T - B) / 2}" fill="var(--good-soft)"/><text x="${qx + 8}" y="${qy + 16}" font-size="11" font-weight="700" fill="var(--ok)">better on both</text>
      ${[0, 1, 2, 3].map((i) => { const val = x0 + ((i + 0.5) / 4) * (x1 - x0); return `<line x1="${sx(val)}" x2="${sx(val)}" y1="${T}" y2="${H - B}" stroke="var(--line)"/><text x="${sx(val)}" y="${H - B + 16}" text-anchor="middle" font-size="11" fill="var(--muted)">${tick(val)}</text>`; }).join('')}
      ${[0, 1, 2, 3].map((i) => { const val = y0 + ((i + 0.5) / 4) * (y1 - y0); return `<line x1="${L}" x2="${W - R}" y1="${sy(val)}" y2="${sy(val)}" stroke="var(--line)"/><text x="${L - 6}" y="${sy(val) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${tick(val)}</text>`; }).join('')}
      <text x="${(L + W - R) / 2}" y="${H - 10}" text-anchor="middle" font-size="12" fill="var(--ink)">${esc(o.metrics[mx][0])} — ${lowBetter(mx) ? 'lower is better' : 'higher is better'}</text>
      <text x="16" y="${(T + H - B) / 2}" text-anchor="middle" font-size="12" fill="var(--ink)" transform="rotate(-90 16 ${(T + H - B) / 2})">${esc(o.metrics[my][0])} — ${lowBetter(my) ? 'lower is better' : 'higher is better'}</text>
      ${pts.map((q) => { const right = sx(q.x) > W - 210; return `<a href="${q.r.href}"><g opacity="${q.dom ? 0.4 : 1}" data-about="${esc(q.r.supplier)}"><circle cx="${sx(q.x)}" cy="${sy(q.y)}" r="9" fill="${color(q.r.supplier)}" stroke="var(--card)" stroke-width="2"><title>${esc(q.r.supplier)}: ${tick(q.x)} · ${tick(q.y)}</title></circle>
        <text x="${right ? sx(q.x) - 14 : sx(q.x) + 14}" text-anchor="${right ? 'end' : 'start'}" y="${sy(q.y) + 4}" font-size="12" font-weight="700" fill="var(--ink)">${esc(q.r.supplier.split(' ')[0])}${q.dom ? ' (beaten)' : ''}</text></g></a>`; }).join('')}
    </svg>`;
    const opt = (sel) => keys.map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(o.metrics[k][0])}</option>`).join('');
    box.innerHTML = `<form class="filters"><label>Across<select name="mx">${opt(mx)}</select></label><label>Up<select name="my">${opt(my)}</select></label>
      <span class="muted small">Greyed: another ${capex ? 'quote' : 'offer'} is at least as good on both and better on one.</span></form>
      <div class="card chartcard">${pts.length ? svg : '<p class="muted">No offers have both of these measures.</p>'}</div>
      ${missing.length ? `<p class="muted small">Not plotted (measure unknown): ${missing.map((r) => esc(r.supplier)).join(', ')}.</p>` : ''}`;
    bindFilters({ view: 'matrix' });
  }
}

// ── Help pane: advice for the page on the right; a drawer on narrow screens ──
const ADVICE_PAGES = { offers: 'offers', contract: 'contract', budget: 'budget', invoices: 'invoices', renewals: 'renewals', suppliers: 'suppliers' };
const INTEL = { market: 'Market prices', site: 'EMS site data', supplier: 'Supplier record', contract: 'Contract terms', offers: 'Offers & quotes', budget: 'Budget', invoices: 'Invoice checks' };
const narrow = () => window.matchMedia('(max-width: 1200px)').matches;
let helpOpen = true;
try { helpOpen = localStorage.getItem('fp.helpOpen') !== '0'; } catch { /* default open */ }
let helpSeq = 0;
function setHelp(state) {
  const pane = $('#help'); const btn = $('#helpBtn');
  const has = state === 'items' || state === 'loading';
  btn.hidden = !has; pane.hidden = !has;
  document.body.classList.toggle('help-on', has && helpOpen && !narrow());
  btn.setAttribute('aria-expanded', String(narrow() ? document.body.classList.contains('help-open') : helpOpen));
}
async function addAdvice(name) {
  const seq = ++helpSeq;
  const pane = $('#help'); const btn = $('#helpBtn');
  document.body.classList.remove('help-open');
  const topic = ADVICE_PAGES[name]; const p = qs();
  if (!topic || (['offers', 'budget'].includes(topic) && !p.get('site'))) { setHelp('none'); return; }
  pane.innerHTML = '<p class="muted small">Working out advice…</p>';
  btn.innerHTML = '<svg aria-hidden="true"><use href="#i-advice"/></svg>Advice <span class="n">…</span>'; setHelp('loading');
  let items;
  try { items = await api(`advice/${topic}?${clean({ ...Object.fromEntries(p), ...(topic === 'contract' ? { id: p.get('id') } : {}) })}`); }
  catch { items = []; }
  if (seq !== helpSeq) return;
  if (!items.length) { setHelp('none'); return; }
  const used = [...new Set(items.flatMap((x) => x.intel || []))];
  const high = items.filter((x) => x.priority === 'high').length;
  btn.innerHTML = `<svg aria-hidden="true"><use href="#i-advice"/></svg>Advice <span class="n ${high ? 'hot' : ''}">${high || items.length}</span>`;
  pane.innerHTML = `<header><h2><svg aria-hidden="true"><use href="#i-advice"/></svg>Advice for this page</h2><button type="button" class="ghost close" id="helpClose" aria-label="Close advice">×</button></header>
    <p class="muted small">Based on ${used.map((k) => INTEL[k] || k).join(' · ')}</p>
    <ol>${items.map((x) => `<li class="adv adv-${x.priority}" ${x.about ? `data-about="${esc(x.about)}"` : ''}>
      <div class="t">${pill(x.priority, x.priority === 'high' ? 'high' : x.priority === 'medium' ? 'medium' : 'low')}<b>${esc(x.title)}</b></div>
      <p>${esc(x.why)}</p>
      <div class="intel">${(x.intel || []).map((k) => `<span>${esc(INTEL[k] || k)}</span>`).join('')}${x.href ? `<a href="${esc(x.href)}">open →</a>` : ''}</div></li>`).join('')}</ol>`;
  setHelp('items');
}
// Toggle: a pane beside the page on wide screens (remembered), a drawer on narrow ones.
document.addEventListener('click', (e) => {
  if (e.target.closest('#helpBtn')) {
    if (narrow()) document.body.classList.toggle('help-open');
    else { helpOpen = !helpOpen; try { localStorage.setItem('fp.helpOpen', helpOpen ? '1' : '0'); } catch { /* this session only */ } }
    setHelp('items');
  } else if (e.target.closest('#helpClose')) {
    if (narrow()) document.body.classList.remove('help-open'); else { helpOpen = false; try { localStorage.setItem('fp.helpOpen', '0'); } catch { /* this session only */ } }
    setHelp('items');
  }
});
window.matchMedia('(max-width: 1200px)').addEventListener('change', () => { if (!$('#help').hidden) setHelp('items'); });
// Advice ⇄ what it's about: hovering one lights up the other.
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest('[data-about]');
  const key = el?.dataset.about || '';
  document.querySelectorAll('.about-hl').forEach((x) => { if (x.dataset.about !== key) x.classList.remove('about-hl'); });
  if (key) document.querySelectorAll(`[data-about="${CSS.escape(key)}"]`).forEach((x) => x.classList.add('about-hl'));
});

// ── Settings → Deadlines & renewals ──
function deadlineBlock(s, isAdmin) {
  const f = (name, label, value, unit, help, min, max) => `<label>${label}<span class="inline"><input name="${name}" type="number" min="${min}" max="${max}" step="1" value="${value}" ${isAdmin ? '' : 'disabled'} style="width:6em"> ${unit}</span><span class="muted small">${help}</span></label>`;
  return `<section class="card settings-block">
    <h2>Deadlines &amp; renewals</h2>
    <p class="muted">How far ahead the app looks and when it reminds people. End dates and notice deadlines are calculated from each contract (end date or term, tacit renewals, notice period); these settings decide what is shown and when.${isAdmin ? '' : ' Only an admin can change them.'}</p>
    <form id="deadlineForm" class="deadline-form">
      ${f('overviewDays', 'Overview: deadlines within', s.overviewDays, 'days', 'The “Deadlines” list on the Overview.', 1, 730)}
      ${f('renewalHorizonMonths', 'Renewals: contracts ending within', s.renewalHorizonMonths, 'months', 'The Renewal timeframe page.', 1, 60)}
      ${f('tenderLeadMonths', 'Start the tender', s.tenderLeadMonths, 'months before the end', 'A “Start tender” deadline per contract; a contract can set its own.', 0, 36)}
      ${f('defaultRenewalMonths', 'Tacit renewal without a stated period', s.defaultRenewalMonths, 'months', 'When a contract renews tacitly but states no renewal period or term.', 1, 120)}
      <label>Reminders<span class="inline"><input name="reminderDays" value="${(s.reminderDays || []).join(', ')}" ${isAdmin ? '' : 'disabled'} style="width:14em"> days before</span><span class="muted small">Sent to the right roles on these days, on the day itself, and once when overdue.</span></label>
    </form>
    ${isAdmin ? '<p><button form="deadlineForm">Save</button> <span class="muted" id="deadlineSaved"></span></p>' : ''}
  </section>`;
}
function wireDeadlines() {
  const form = $('#deadlineForm'); if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const body = Object.fromEntries(['overviewDays', 'renewalHorizonMonths', 'tenderLeadMonths', 'defaultRenewalMonths'].map((k) => [k, Number(f.get(k))]));
    body.reminderDays = f.get('reminderDays');
    try {
      const r = await api('settings/deadlines', { method: 'PUT', body: JSON.stringify(body) });
      $('#deadlineSaved').textContent = `Saved; ${r.sync.moved + r.sync.created} deadline(s) updated across ${r.sync.contracts} contracts.`;
    } catch (err) { $('#deadlineSaved').textContent = err.message; }
  };
}

// ── Settings → Categories (admin) ──
async function adminCategories(allRoles) {
  const { categories, icons } = await api('categories');
  catList = categories;
  const sec = document.createElement('section');
  sec.className = 'card settings-block';
  sec.innerHTML = `<h2>Document categories</h2>
    <p class="muted">What the reader looks for, the icon it gets, who is told, and which extra data to pull out. Built-in categories can be switched off, not deleted.</p>
    <div class="wrap"><table><tr><th>Category</th><th>On</th><th>Notify</th><th>Extra fields</th><th></th></tr>
    ${categories.map((c) => `<tr><td>${catTag(c.key)}<div class="muted small">${esc(c.description || '')}</div></td>
      <td><input type="checkbox" data-toggle="${esc(c.key)}" ${c.enabled ? 'checked' : ''} aria-label="Enable ${esc(c.label)}"></td>
      <td>${(c.roles || []).map((r) => pill(r, 'info')).join(' ')}</td><td>${(c.fields || []).map((f) => esc(f.label)).join(', ') || '<span class="muted">—</span>'}</td>
      <td class="n"><button class="ghost" data-cat="${esc(c.key)}">Edit</button></td></tr>`).join('')}</table></div>
    <p><button class="ghost" id="catNew">+ Add category</button></p>
    <form class="editor" id="catForm" hidden></form>`;
  view.append(sec);

  const form = sec.querySelector('#catForm');
  const fieldRow = (f = {}) => `<div class="field-row"><input name="f_label" placeholder="Field, e.g. Policy number" value="${esc(f.label || '')}"><input name="f_key" placeholder="key (auto)" value="${esc(f.key || '')}"><input name="f_desc" placeholder="Hint for the reader (optional)" value="${esc(f.description || '')}"><button type="button" class="ghost" data-rm>Remove</button></div>`;
  const open = (c) => {
    const isNew = !c;
    c ||= { label: '', description: '', icon: 'tag', roles: [], fields: [], enabled: true };
    form.hidden = false;
    form.innerHTML = `<h3>${isNew ? 'New category' : `Edit ${esc(c.label)}`}</h3>
      <div class="filters"><label>Name<input name="label" required value="${esc(c.label)}"></label>
        <label style="flex:1">What it is (helps the reader recognise it)<input name="description" value="${esc(c.description || '')}" style="width:100%"></label></div>
      <fieldset><legend>Icon</legend><div class="icon-pick">${icons.map((i) => `<label title="${i}"><input type="radio" name="icon" value="${i}" ${c.icon === i ? 'checked' : ''}><span><svg class="cat-ico"><use href="#cat-${i}"/></svg></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>Notify by default</legend><div class="kinds">${allRoles.map((r) => `<label class="check"><input type="checkbox" name="role" value="${r}" ${(c.roles || []).includes(r) ? 'checked' : ''}><span>${r}</span></label>`).join('')}</div></fieldset>
      <fieldset><legend>Extra fields to extract</legend><div id="fields">${(c.fields || []).map(fieldRow).join('')}</div>
        <button type="button" class="ghost" id="addField">+ Field</button></fieldset>
      <p><button>Save category</button> <button type="button" class="ghost" id="catCancel">Cancel</button>${!isNew && !c.builtin ? ' <button type="button" class="ghost" id="catDelete">Delete category</button>' : ''} <span class="muted" id="catMsg"></span></p>`;
    form.querySelector('#addField').onclick = () => form.querySelector('#fields').insertAdjacentHTML('beforeend', fieldRow());
    form.querySelector('#fields').onclick = (e) => { if (e.target.dataset.rm != null) e.target.closest('.field-row').remove(); };
    form.querySelector('#catCancel').onclick = () => { form.hidden = true; };
    form.querySelector('#catDelete')?.addEventListener('click', async () => {
      if (!confirm(`Delete category "${c.label}"? Documents already filed under it keep their label.`)) return;
      await api(`categories/${encodeURIComponent(c.key)}`, { method: 'DELETE' }); render();
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const fields = [...form.querySelectorAll('.field-row')].map((r) => ({ label: r.querySelector('[name=f_label]').value, key: r.querySelector('[name=f_key]').value, description: r.querySelector('[name=f_desc]').value })).filter((f) => f.label.trim());
      const body = JSON.stringify({ label: fd.get('label'), description: fd.get('description'), icon: fd.get('icon') || 'tag', roles: fd.getAll('role'), fields });
      try {
        await api(isNew ? 'categories' : `categories/${encodeURIComponent(c.key)}`, { method: isNew ? 'POST' : 'PUT', body });
        await loadCats(true); render();
      } catch (err) { form.querySelector('#catMsg').textContent = err.message; }
    };
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  sec.querySelectorAll('[data-cat]').forEach((b) => (b.onclick = () => open(categories.find((c) => c.key === b.dataset.cat))));
  sec.querySelector('#catNew').onclick = () => open(null);
  sec.querySelectorAll('[data-toggle]').forEach((t) => (t.onchange = async () => {
    await api(`categories/${encodeURIComponent(t.dataset.toggle)}`, { method: 'PUT', body: JSON.stringify({ enabled: t.checked }) });
    await loadCats(true);
  }));
}

// ── Settings → Document sources (admin) ──
async function adminSources() {
  const [sources, customers] = await Promise.all([api('sources'), api('customers')]);
  const sec = document.createElement('section');
  sec.className = 'card settings-block';
  const linkText = (s) => (s.mode === 'customer'
    ? `One customer: <b>${esc(s.Customer?.name || '?')}</b>${s.Site ? ` / ${esc(s.Site.name)}` : ''}`
    : 'Each subfolder is a customer (<code>&lt;Customer&gt;/Inbox</code>, <code>&lt;Customer&gt;/&lt;Site&gt;/Inbox</code>)');
  sec.innerHTML = `<h2>Document sources (Nextcloud)</h2>
    <p class="muted">Folders the worker picks documents from every few minutes. Processed files move to <code>Archive/&lt;category&gt;/&lt;year&gt;</code>, unreadable ones to <code>Review</code>, next to where they were found.</p>
    ${sources.length ? `<div class="wrap"><table><tr><th>Folder</th><th>Linked to</th><th>On</th><th>Last run</th><th></th></tr>
    ${sources.map((s) => `<tr><td><b>${esc(s.label || s.path)}</b><div class="muted small"><code>${esc(s.path)}</code></div></td><td>${linkText(s)}</td>
      <td><input type="checkbox" data-src-toggle="${s.id}" ${s.enabled ? 'checked' : ''} aria-label="Enable ${esc(s.path)}"></td>
      <td class="muted small">${s.lastPolledAt ? `${esc(s.lastPolledAt.slice(0, 16).replace('T', ' '))}<br>${esc(s.lastResult?.error || `${s.lastResult?.files ?? 0} file(s)`)}` : 'never'}</td>
      <td class="n"><button class="ghost" data-src-edit="${s.id}">Edit</button></td></tr>`).join('')}</table></div>` : '<div class="card empty">No folders yet.</div>'}
    <p><button class="ghost" id="srcNew">+ Add folder</button></p>
    <form class="editor" id="srcForm" hidden></form>`;
  view.append(sec);
  const form = sec.querySelector('#srcForm');
  const open = (s) => {
    const isNew = !s;
    s ||= { path: '', label: '', mode: 'customers', enabled: true };
    form.hidden = false;
    form.innerHTML = `<h3>${isNew ? 'Add folder' : `Edit ${esc(s.label || s.path)}`}</h3>
      <div class="filters"><label style="flex:1">Nextcloud folder<input name="path" required value="${esc(s.path)}" placeholder="/Customers" style="width:100%"></label>
        <button type="button" class="ghost" id="browseBtn">Browse…</button><label>Label<input name="label" value="${esc(s.label || '')}"></label></div>
      <div class="card" id="browser" hidden></div>
      <fieldset><legend>How files in this folder are linked</legend>
        <label class="check"><input type="radio" name="mode" value="customers" ${s.mode !== 'customer' ? 'checked' : ''}><span><b>Each subfolder is a customer</b><br><span class="muted">Files are taken from &lt;Customer&gt;/Inbox and &lt;Customer&gt;/&lt;Site&gt;/Inbox; customers are matched or created by folder name.</span></span></label>
        <label class="check"><input type="radio" name="mode" value="customer" ${s.mode === 'customer' ? 'checked' : ''}><span><b>This whole folder belongs to one customer</b><br><span class="muted">Every file below it is filed for the customer (and site) chosen here.</span></span></label>
        <div class="filters" id="custPick"><label>Customer<select name="customerId"><option value="">—</option>${customers.map((c) => `<option value="${c.id}" ${s.CustomerId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label>Site (optional)<select name="siteId"><option value="">Any / match by content</option></select></label></div>
      </fieldset>
      <p><button>Save folder</button> <button type="button" class="ghost" id="srcCancel">Cancel</button>${isNew ? '' : ' <button type="button" class="ghost" id="srcDelete">Remove</button>'} <span class="muted" id="srcMsg"></span></p>`;
    const cust = form.customerId; const site = form.siteId;
    const fillSites = () => {
      const c = customers.find((x) => String(x.id) === cust.value);
      site.innerHTML = `<option value="">Any / match by content</option>${(c?.Sites || []).map((x) => `<option value="${x.id}" ${s.SiteId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}`;
    };
    const syncMode = () => { form.querySelector('#custPick').hidden = form.mode.value !== 'customer'; };
    cust.onchange = fillSites; fillSites();
    form.querySelectorAll('input[name=mode]').forEach((r) => (r.onchange = syncMode)); syncMode();
    const browser = form.querySelector('#browser');
    const browseTo = async (p) => {
      browser.hidden = false; browser.innerHTML = '<span class="muted">Loading…</span>';
      try {
        const r = await api(`nextcloud/browse?path=${encodeURIComponent(p || '/')}`);
        const up = r.path.replace(/\/[^/]+\/?$/, '') || '/';
        browser.innerHTML = `<div class="toolbar"><b><code>${esc(r.path)}</code></b> <button type="button" class="ghost" data-use="${esc(r.path)}">Use this folder</button>${r.path !== '/' ? ` <a href="#" data-go="${esc(up)}">↑ up</a>` : ''}</div>
          <ul class="uploads">${r.folders.map((f) => `<li><svg aria-hidden="true"><use href="#cat-other"/></svg><a href="#" data-go="${esc(f.path)}">${esc(f.name)}</a></li>`).join('') || '<li class="muted">No subfolders</li>'}</ul>`;
      } catch (err) { browser.innerHTML = `<span class="failed">${esc(err.message)}</span>`; }
    };
    form.querySelector('#browseBtn').onclick = () => browseTo(form.path.value || '/');
    browser.onclick = (e) => {
      const go = e.target.closest('[data-go]'); const use = e.target.closest('[data-use]');
      if (go) { e.preventDefault(); browseTo(go.dataset.go); }
      if (use) { form.path.value = use.dataset.use; browser.hidden = true; }
    };
    form.querySelector('#srcCancel').onclick = () => { form.hidden = true; };
    form.querySelector('#srcDelete')?.addEventListener('click', async () => {
      if (!confirm(`Stop picking documents from ${s.path}? Files already filed stay where they are.`)) return;
      await api(`sources/${s.id}`, { method: 'DELETE' }); render();
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const body = JSON.stringify({ path: fd.get('path'), label: fd.get('label'), mode: fd.get('mode'), customerId: fd.get('customerId'), siteId: fd.get('siteId'), enabled: s.enabled !== false });
      try { await api(isNew ? 'sources' : `sources/${s.id}`, { method: isNew ? 'POST' : 'PUT', body }); render(); } catch (err) { form.querySelector('#srcMsg').textContent = err.message; }
    };
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  sec.querySelector('#srcNew').onclick = () => open(null);
  sec.querySelectorAll('[data-src-edit]').forEach((b) => (b.onclick = () => open(sources.find((s) => String(s.id) === b.dataset.srcEdit))));
  sec.querySelectorAll('[data-src-toggle]').forEach((t) => (t.onchange = () => api(`sources/${t.dataset.srcToggle}`, { method: 'PUT', body: JSON.stringify({ enabled: t.checked }) })));
}

/** Contract/offer page: where it stands in the EMS, and the one action that moves it. */
function emsPanel(c) {
  const canAct = (me?.roles || []).some((r) => r === 'procurement' || r === 'admin');
  if (c.kind === 'offer') {
    if (c.status === 'accepted') return `<div class="card ems ok">${pill('accepted', 'ok')} This offer was accepted; see the contract it became under Renewals.</div>`;
    return `<div class="card ems"><b>Choose this offer?</b><p class="muted small">Accepting makes it the new contract here and records it in the EMS, so the EMS prices ${esc(c.Site?.name || 'the site')} with it${c.Site?.emsSiteId ? '' : ' — the site is created in the EMS first'}.</p>
      ${canAct ? '<button id="emsAct">Accept as the new contract</button>' : '<p class="muted small">Procurement can accept it.</p>'}</div>`;
  }
  const status = c.emsContractId
    ? `${pill('in EMS', 'ok')} EMS contract #${c.emsContractId}${c.emsSyncedAt ? ` · ${esc(String(c.emsSyncedAt).slice(0, 16).replace('T', ' '))}` : ''}`
    : c.emsSyncError ? `${pill('not in EMS', 'failed')} ${esc(c.emsSyncError)}` : `${pill('not in EMS', 'info')} Not recorded in the EMS yet.`;
  return `<div class="card ems"><b>EMS</b> <span>${status}</span>
    ${(c.emsSyncNotes || []).length ? `<ul class="small">${c.emsSyncNotes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${canAct ? `<p><button id="emsAct" class="${c.emsContractId ? 'ghost' : ''}">${c.emsContractId ? 'Send again' : c.emsSyncError ? 'Try again' : 'Send to EMS'}</button></p>` : ''}</div>`;
}

// Same set the server pipeline accepts (src/ingest/nextcloud.js).
const ACCEPT = '.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.eml';

const KIND_LABEL = {
  contract: 'New contract', offer: 'New offer', invoice: 'New invoice', credit_note: 'Credit note', advance_payment: 'Advance payment',
  bank_statement: 'Bank statement', receipt: 'Purchase document / receipt', asset_nameplate: 'Asset nameplate', installation_picture: 'Installation picture',
  works_quote: 'Works quote', equipment_quote: 'Equipment quote', asset_guarantee: 'Guarantee', invoice_differs: 'Invoice differs from EMS', high_risk: 'High-risk contract or offer', deadline: 'Deadlines & renewals',
  recommendation: 'Procurement advice', review_needed: 'Document needs review',
};

// ── helpers ──
const kpi = (v, label, href) => `<div class="card kpi">${href ? `<a href="${href}">` : ''}<b>${esc(v)}</b><span>${esc(label)}</span>${href ? '</a>' : ''}</div>`;
// Contract dates: what the contract says and what follows from it (end of the current period,
// notice deadline, tender start), each with how it was found. Offers show only their terms.
function contractDatesGrid(c) {
  const t = c.terms || {}; const d = c.dates || {}; const s = d.sources || {};
  const notice = t.noticePeriodMonths != null ? `${t.noticePeriodMonths} months` : c.noticePeriodDays != null ? `${c.noticePeriodDays} days` : null;
  const term = t.termMonths ? `${t.termMonths} months` : null;
  const renew = c.autoRenewal ? `yes${d.renewalTermMonths ? `, by ${d.renewalTermMonths} months` : ''}` : 'no';
  const base = `<div class="grid">${kvn('Start', d.start, s.start)}${kvn('Term', term)}${kvn('Tacit renewal', renew)}${kvn('Notice period', notice)}</div>`;
  if (c.kind !== 'contract') return base;
  const canEdit = (me?.roles || []).some((r) => r === 'procurement' || r === 'admin');
  return `${base}<div class="grid">${kvn(d.renewals ? 'Current period ends' : 'Ends', d.end || 'not found', s.end || 'no end date or term in the contract')}${kvn('Notice deadline', d.noticeDeadline || '—', s.notice || 'no notice period found')}${kvn('Start tender', d.tenderStart || '—', s.tender)}</div>
    ${canEdit && d.end ? `<form id="leadForm" class="toolbar"><label>Tender lead time for this contract <input name="lead" type="number" min="0" max="36" step="1" style="width:5em" value="${c.tenderLeadMonths ?? ''}" placeholder="default"> months</label> <button class="ghost">Save</button> <span class="muted" id="leadSaved">Empty = the default in Settings.</span></form>` : ''}`;
}
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'leadForm') return;
  e.preventDefault();
  const v = e.target.lead.value;
  try { await api(`contracts/${qs().get('id')}`, { method: 'PATCH', body: JSON.stringify({ tenderLeadMonths: v === '' ? null : Number(v) }) }); render(); }
  catch (err) { $('#leadSaved').textContent = err.message; }
});
const kvn = (k, v, note) => `<div class="card kpi"><span>${esc(k)}</span><b style="font-size:16px">${esc(v ?? '—')}</b>${note ? `<span class="muted small">${esc(note)}</span>` : ''}</div>`;
const kv = (k, v) => `<div class="card kpi"><span>${esc(k)}</span><b style="font-size:16px">${esc(v ?? '—')}</b></div>`;
const obligationsTable = (o) => (o.length ? `<div class="wrap"><table><tr><th>Due</th><th>What</th><th>Site</th><th></th></tr>${o.map((x) => `<tr><td>${esc(x.dueDate)}</td><td>${x.ContractId ? `<a href="#/contract?id=${x.ContractId}">${esc(x.title)}</a>` : esc(x.title)}</td><td>${esc(x.Site?.name || '')}</td><td>${x.id ? `<button class="ghost" data-done="${x.id}">Done</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">Nothing due.</p>');
const renewalsTable = (r) => (r.length ? `<div class="wrap"><table><tr><th>Supplier</th><th>Utility</th><th>Notice deadline</th><th class="n">Days left</th><th>Ends</th><th>Tacit renewal</th></tr>${r.map((x) => `<tr data-about="${esc(x.supplier)}"><td><a href="#/contract?id=${x.id}">${esc(x.supplier)}</a></td><td>${esc(x.utility)}</td><td title="${esc(x.sources?.notice || '')}">${x.noticeKnown === false ? `<span class="muted">no notice period found</span>` : esc(x.noticeDeadline)}</td><td class="n">${pill(x.daysToNotice, x.daysToNotice < 30 ? 'high' : x.daysToNotice < 90 ? 'medium' : 'low')}</td><td title="${esc(x.sources?.end || '')}">${esc(x.endDate)}${x.renewals ? ` <span class="muted small">renewed ${x.renewals}×</span>` : x.sources?.end?.startsWith('calculated') ? ' <span class="muted small">calculated</span>' : ''}</td><td>${x.autoRenewal ? 'yes' : 'no'}</td></tr>`).join('')}</table></div>` : '<p class="muted">No contracts ending in this horizon.</p>');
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
  const name = pageName();
  // A bare link (no scope in it) opens in the scope this browser used last.
  if (!SCOPE_KEYS.some((k) => qs().has(k))) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('fp.scope') || 'null'); } catch { /* none */ }
    if (saved && SCOPE_KEYS.some((k) => saved[k])) { location.replace(`#/${name}?${clean({ ...Object.fromEntries(qs()), ...saved })}`); return; }
  }
  document.querySelectorAll('.side-foot a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${name}`));
  try {
    await drawScope();
    await (routes[name] || routes[''])();
    addAdvice(name);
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
