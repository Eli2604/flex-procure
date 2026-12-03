// Records the LinkedIn showcase video from the DEMO stack (dummy data only), with captions,
// a visible cursor and title cards, then encodes it to MP4. Same technique as Nourish's
// recorder: DevTools screencast frames → ffmpeg in a container (no ffmpeg on the host).
//
//   bash tools/demo/up.sh down; bash tools/demo/up.sh       # fresh dummy data (the video accepts an offer)
//   node tools/demo/record.cjs <output folder> [ems-url]
//
// ems-url (optional): the EMS running on its own DEMO database seeded with the EMS's fixture
// organisations (bash tools/demo/ems-demo.sh up → http://127.0.0.1:3170). The video signs in
// as the fixture customer Brouwerij De Kade (EMS_DEMO_USER / EMS_DEMO_PASSWORD) and shows its
// sites on the map, a site's build-up, the optimiser's schedule and the agent chat. Use
// 127.0.0.1 for the EMS, not localhost: cookies ignore the port, and the two apps would
// otherwise overwrite each other's session. Without it the EMS part is a card.
// Playwright: `npm install playwright@1.49.1` in a scratch folder and set PLAYWRIGHT=<that folder>/node_modules/playwright.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs'); const { FOLDER, ARCH } = require('./scenes.cjs'); const path = require('path'); const { execFileSync } = require('child_process');

const OUT = path.resolve(process.argv[2] || 'demo-video'); const EMS = process.argv[3] || null;
const APP = process.env.DEMO_URL || 'http://localhost:3160';
// The logo, inlined: the EMS pages' content policy blocks images from the procure address.
const ICON = require('fs').readFileSync(require('path').join(__dirname, '../../src/web/public/icon.svg'), 'utf8').replace(/<\?xml[^>]*>/, '');
const W = 1280; const H = 720;
fs.mkdirSync(OUT, { recursive: true });

// Captions, cursor and cards in the FleX palette (navy + teal), injected into every page.
const OVERLAY = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
  #demo-cap{pointer-events:none;position:fixed;right:28px;bottom:26px;z-index:99999;max-width:520px;background:rgba(11,23,64,.94);color:#fff;border-radius:14px;padding:14px 18px;font:15px/1.45 'Hanken Grotesk',system-ui,sans-serif;box-shadow:0 12px 40px #0006;opacity:0;transform:translateY(10px);transition:all .45s;border-left:4px solid #2EE6C8}
  #demo-cap.on{opacity:1;transform:none}#demo-cap b{display:block;font:700 18px Sora,system-ui,sans-serif;margin-bottom:3px;color:#2EE6C8}
  #demo-cur{position:fixed;z-index:100000;width:22px;height:22px;border-radius:50%;background:rgba(46,230,200,.35);border:2px solid #0B8F7D;pointer-events:none;left:640px;top:360px;transition:left .4s cubic-bezier(.4,0,.2,1),top .4s cubic-bezier(.4,0,.2,1),transform .15s}
  #demo-cur.down{transform:scale(.7)}
  #demo-card{position:fixed;inset:0;z-index:100001;background:linear-gradient(135deg,#0B1740,#0E4A6B);color:#fff;display:grid;place-items:center;text-align:center;font-family:Sora,system-ui,sans-serif;transition:opacity .6s}
  #demo-card h1{color:#fff!important;font-size:60px;margin:0;letter-spacing:-.01em}#demo-card h1 .x{color:#2EE6C8}#demo-card p{font:21px/1.5 'Hanken Grotesk',system-ui,sans-serif;margin:14px 0 0;color:#D8E3F5}
  #demo-card small{display:block;margin-top:26px;font:14px 'Hanken Grotesk',system-ui,sans-serif;opacity:.8}#demo-card .logo{width:84px;height:84px;margin:0 auto 18px}#demo-card .logo svg{width:100%;height:100%;display:block}\`;
  const cap = document.createElement('div'); cap.id = 'demo-cap'; const cur = document.createElement('div'); cur.id = 'demo-cur';
  const add = () => { document.head.appendChild(css); document.body.appendChild(cap); document.body.appendChild(cur); };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
  window.demoCaption = (t, s) => { cap.classList.remove('on'); setTimeout(() => { cap.innerHTML = t ? '<b>' + t + '</b>' + (s || '') : ''; if (t) cap.classList.add('on'); }, 250); };
  window.demoCard = (h, p, small, icon) => { let c = document.getElementById('demo-card'); if (!h) { if (c) { c.style.opacity = 0; setTimeout(() => c.remove(), 650); } return; }
    if (!c) { c = document.createElement('div'); c.id = 'demo-card'; document.body.appendChild(c); } c.style.opacity = 1;
    c.innerHTML = '<div>' + (icon ? '<div class="logo">' + icon + '</div>' : '') + '<h1>' + h + '</h1><p>' + p + '</p>' + (small ? '<small>' + small + '</small>' : '') + '</div>'; };
  window.demoScene = (html) => { let c = document.getElementById('demo-scene'); if (!html) { if (c) { c.style.opacity = 0; setTimeout(() => c.remove(), 650); } return; }
    if (!c) { c = document.createElement('div'); c.id = 'demo-scene'; c.style.cssText = 'position:fixed;inset:0;z-index:100002;transition:opacity .6s'; document.body.appendChild(c); } c.style.opacity = 1; c.innerHTML = html; };
  window.demoCursor = (x, y, down) => { cur.style.left = (x - 11) + 'px'; cur.style.top = (y - 11) + 'px'; cur.classList.toggle('down', !!down); };
})();`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-GB', colorScheme: 'light' });
  await context.addInitScript(OVERLAY);
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept()); // the "Accept this offer?" confirmation
  const FR = path.join(OUT, 'frames'); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR, { recursive: true });
  const frames = []; const skips = []; const cdp = await context.newCDPSession(page);
  cdp.on('Page.screencastFrame', async (f) => {
    const name = `f${String(frames.length).padStart(5, '0')}.jpg`;
    fs.writeFileSync(path.join(FR, name), Buffer.from(f.data, 'base64')); frames.push({ name, t: f.metadata.timestamp });
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const wait = (ms) => page.waitForTimeout(ms);
  const cap = (t, s) => page.evaluate(([a, b]) => window.demoCaption(a, b), [t, s || '']);
  const card = (h, p, small) => page.evaluate(([a, b, c, i]) => window.demoCard(a, b, c, i), [h, p, small || '', ICON]);
  const point = async (sel, click = true) => {
    const loc = page.locator(sel).first(); await loc.scrollIntoViewIfNeeded().catch(() => {});
    const box = await loc.boundingBox(); if (!box) { console.warn('not found:', sel); return; }
    const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    await page.evaluate(([a, b]) => window.demoCursor(a, b), [x, y]); await wait(450);
    if (click) { await page.evaluate(([a, b]) => window.demoCursor(a, b, true), [x, y]); await wait(90); await loc.click(); await page.evaluate(([a, b]) => window.demoCursor(a, b), [x, y]); }
  };
  // A still for the docs, taken from the same page (JPEG, like the other stills).
  const still = async (name) => { const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 }); fs.writeFileSync(path.join(OUT, name + '.jpg'), Buffer.from(data, 'base64')); };
  const scene = (html) => page.evaluate((h) => window.demoScene(h), html);
  // EMS pages: wait until loaded and settled; the loading time itself is cut from the video.
  const emsGo = async (p) => { const t = Date.now() / 1000; await page.goto(EMS + p, { waitUntil: 'load' }); await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}); await wait(400); skips.push([t + 0.3, Date.now() / 1000 - 0.4]); };
  const scrollTo = (y) => page.evaluate((v) => window.scrollTo({ top: v, behavior: 'smooth' }), y);

  // Sign in before recording starts.
  // Map tiles: CARTO watermarks unkeyed tiles, so the recording asks OpenStreetMap for the same squares.
  await context.route(/basemaps\.cartocdn\.com\/[^/]+\/\d+\/\d+\/\d+/, (r) => {
    const [, z, x, y] = r.request().url().match(/\/(\d+)\/(\d+)\/(\d+)(?:@2x)?\.png/);
    return r.continue({ url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png` });
  });
  if (EMS) { // sign in to the demo EMS first, in a page that is not recorded
    const p2 = await context.newPage(); await p2.goto(`${EMS}/login`);
    await p2.fill('input[type=email], input[name=email]', process.env.EMS_DEMO_USER || 'ci@ems.test');
    await p2.fill('input[type=password]', process.env.EMS_DEMO_PASSWORD || 'demo-showcase');
    await p2.click('button[type=submit]'); await p2.waitForLoadState('load'); await p2.waitForTimeout(1500);
    // Warm the pages the video opens, so the server has its caches filled before recording.
    for (const p of ['/energy/portfolio', '/energy/site/9003']) { await p2.goto(EMS + p, { waitUntil: 'load' }); await p2.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); }
    await p2.close();
  }
  await page.goto(APP); await page.waitForSelector('#login');
  await page.fill('input[name=email]', 'demo@flexprocure.example'); await page.fill('input[name=password]', 'demo-showcase');
  await page.click('#login button'); await page.waitForSelector('.kpi'); await wait(500);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

  // 0. Title
  await card('Procurement, <span class="x">made easy</span>', 'Drop a document. FleX Procure reads it, checks it against<br>real energy data from the EMS, and tells you what to do.', 'FleX Procure + FleX EMS · shown with demo data');
  await wait(3000);

  // 1. A file lands in the customer's folder
  await scene(FOLDER); await card(null); await wait(5400);

  // 2. How it fits together
  await scene(ARCH); await wait(5600);
  await scene(null); await wait(400);

  // 3. Overview, then pick a customer like an account
  await cap('Everything in one place', 'Contracts, offers, deadlines and invoices, across all customers.');
  await wait(1800);
  await point('#acct');
  await cap('Switch customers like accounts', 'Recent first; search by customer, site, town or EAN.');
  await wait(700);
  await point('.acct-pop .it:has-text("Brouwerij De Kade")'); await wait(700);
  await point('#acct'); await wait(250); await point('#acctSites'); await wait(500);
  await point('.acct-pop .it:has-text("Antwerpen brewhouse")'); await wait(700);
  await cap('Utilities, works and equipment', 'The filter only shows what this site actually buys.');
  await point('#utilFilter a:has-text("CHP")', false); await wait(1300);

  // 4. The document that was just dropped, and the other CHP quotes
  await point('#nav a[data-page="documents"]'); await wait(400);
  await point('.chips a.chip:has-text("Equipment quote")'); await wait(500);
  await point('a:has-text("Kraftwerk Systems")'); await wait(400);
  await cap('Read line by line', 'Items, kW, delivery, installation, warranty: ready to compare.');
  await page.locator('h2:has-text("Equipment quote")').scrollIntoViewIfNeeded(); await wait(2200);
  await point('a:has-text("Compare with the other")');
  await cap('Every vendor side by side', 'Price per kW, the budget, and the risk in the terms — with its price history.');
  await wait(2600);
  await cap('Advice beside every page', 'What to do next, and what it is based on: market, contract, supplier record.');
  await point('#help .adv', false); await wait(2400);

  // 5. Electricity offers: vendors, the market over time, price against risk
  await point('#utilFilter a:has-text("Electricity")'); await wait(300);
  await point('#nav a[data-page="offers"]');
  await cap('Offers, vendor by vendor', 'Latest offer each, priced on this site’s measured volume, with every earlier offer.');
  await wait(2600);
  await point('.segtabs a:has-text("Price evolution")');
  await cap('How each vendor moved with the market', 'All customers, against the Cal-27 forward.');
  await wait(2600);
  await point('.segtabs a:has-text("Price vs risk")');
  await cap('Price against risk', 'Any two measures; the better corner is shaded, beaten offers greyed.');
  await wait(2600);
  await point('.segtabs a:has-text("Vendors")'); await wait(500);

  // 6. Clause review of the cheapest-looking offer
  await point('.vcol h3 a:has-text("Nordwind Power")'); await wait(400);
  await cap('Cheapest isn’t safest', 'Every clause scored from the customer’s side.');
  await page.locator('h2:has-text("Clause review")').scrollIntoViewIfNeeded(); await wait(2600);

  // 7. Accept the best offer → the EMS gets the contract
  await page.goBack(); await wait(600); await scrollTo(0);
  await point('.vcol h3 a:has-text("Helios Stroom")'); await wait(400);
  await cap('Accept, and the EMS knows', 'The contract goes to the EMS over MCP, and it optimises with it.');
  await point('#emsAct'); await wait(2400);

  // 8. Invoices, line by line
  await point('#nav a[data-page="invoices"]'); await wait(300);
  await point('.chips a.chip:has-text("Differs")'); await wait(500);
  await point('a:has-text("VOL-26-0008")'); await wait(400);
  await cap('Billed 12% more than the meter measured', 'Caught line by line, with the amount to claim back.');
  await page.locator('#lines').scrollIntoViewIfNeeded(); await wait(2800);

  // 9. Budget, renewals
  await point('#nav a[data-page="budget"]');
  await cap('Budget vs actual, explained', 'What usage and market prices added.');
  await wait(2400);
  await point('#nav a[data-page="renewals"]');
  await cap('No silent renewals', 'Every notice deadline, reminded to the right people.');
  await wait(2000); await cap(null);

  // 10. The EMS, for the same customer
  if (EMS) {
    await card('+ the FleX EMS', 'Same customer, the energy side: it measures, forecasts and optimises<br>every site, and gives FleX Procure the numbers to check every euro.', 'Signed in as the demo customer Brouwerij De Kade');
    await wait(2600);
    await emsGo('/energy/portfolio'); await card(null); await wait(700);
    await cap('Every site on one map', 'Status, solar, grid offtake and the market right now.');
    await wait(1800); await still('ems-map'); await wait(300);
    await emsGo('/energy/site/9003');
    await page.waitForFunction(() => /\d/.test(document.getElementById('liveSitePowerVal')?.textContent || ''), null, { timeout: 30000 }).catch(() => console.warn('no live reading on the site page'));
    await cap('Live, every ten seconds', 'Grid, solar, battery, heat pump and chargers.');
    await wait(2000); await still('ems-live');
    await cap('How the site is built', 'The model the optimiser plans with.');
    await page.locator('h2:has-text("Site view")').first().scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -90)); await wait(2400);
    await point('#tabBtn-charts'); await wait(400);
    await cap('The next 24 hours, planned', 'Per quarter-hour, against day-ahead prices.');
    const t1 = Date.now() / 1000;
    await point('button:has-text("Run optimizer")');
    await page.locator('text=prices from').first().waitFor({ timeout: 60000 }).catch(() => {});
    skips.push([t1 + 1, Date.now() / 1000]);
    await page.locator('text=prices from').first().scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, 260)); await wait(400);
    await cap('Charge on midday sun, discharge into the evening peak', 'Battery, heat pump and chargers planned together.');
    await wait(1800); await still('ems-schedule'); await wait(800);
    await point('#opsChatBubble'); await wait(400);
    await cap('Ask the agents', 'AI agents using the EMS’s own tools: schedules, prices, assets.');
    const before = await page.locator('#opsChatMessages > *').count();
    await page.locator('#opsChatInput').pressSequentially(process.env.EMS_DEMO_QUESTION || 'Why does the battery charge around midday?', { delay: 14 });
    await wait(250); await page.keyboard.press('Enter');
    const t0 = Date.now() / 1000;
    await page.waitForFunction((n) => document.querySelectorAll('#opsChatMessages > *').length >= n + 2 || /Error/.test(document.getElementById('opsChatStatus').textContent), before, { timeout: 300000 }).catch(() => console.warn('no agent answer'));
    skips.push([t0 + 0.8, Date.now() / 1000]); // the model's thinking time, cut from the video
    await page.evaluate((n) => { const m = document.getElementById('opsChatMessages'); const ans = m.children[n + 1]; if (ans) m.scrollTop = ans.offsetTop - m.offsetTop - 8; }, before);
    await wait(1500); await still('ems-agent'); await wait(2200);
    await cap(null);
  } else {
    await card('+ the FleX EMS', 'Measured energy, market prices and site plans come from the EMS,<br>and FleX Procure turns them into better contracts.', ''); await wait(3000);
  }

  // 11. Close
  await card('Ask it, too', '“Which invoices don’t match the meter?” · “Which contracts can we still cancel?”<br>Every screen is also an MCP tool, for your assistant and the EMS agents.', 'Open WebUI · Claude · any MCP client');
  await wait(3400);
  await card('Procurement, <span class="x">made easy</span>', 'Contracts · offers · clauses · invoices · equipment · budgets · renewals<br>read by an LLM, checked by rules, connected over MCP.', 'Node.js · MariaDB · Ollama / Claude · Nextcloud · MCP · self-hosted beside the EMS · demo data');
  await wait(4200);

  await cdp.send('Page.stopScreencast'); await context.close(); await browser.close();
  // Each frame lasts until the next one arrived (the screencast only sends changed frames).
  // Waiting (page loads, the model) is cut: the time inside a skip window is removed from
  // whichever frames span it, also the frame shown just before it (a card held on screen while
  // the next page loads sends no new frames), keeping a short beat per window.
  const KEEP = 0.4; const kept = new Set();
  const lines = []; frames.forEach((f, i) => { const next = frames[i + 1]; let d = next ? next.t - f.t : 2;
    if (next) for (const w of skips) { const o = Math.min(next.t, w[1]) - Math.max(f.t, w[0]);
      if (o > 0) { d -= o; if (!kept.has(w)) { kept.add(w); d += Math.min(KEEP, o); } } }
    lines.push(`file 'frames/${f.name}'`, `duration ${Math.max(0.001, d).toFixed(3)}`); });
  lines.push(`file 'frames/${frames[frames.length - 1].name}'`);
  fs.writeFileSync(path.join(OUT, 'frames.txt'), lines.join('\n'));
  execFileSync('docker', ['run', '--rm', '-v', `${OUT}:/work`, '-w', '/work', 'linuxserver/ffmpeg:version-7.1-cli', '-y', '-f', 'concat', '-safe', '0', '-i', 'frames.txt',
    '-vf', `fps=30,format=yuv420p,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=white`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', 'flex-procure-linkedin.mp4'], { stdio: 'ignore' });
  const mp4 = path.join(OUT, 'flex-procure-linkedin.mp4');
  console.log('frames:', frames.length, '| seconds recorded:', (frames[frames.length - 1].t - frames[0].t).toFixed(1), '| cut:', skips.map(([a, b]) => (b - a).toFixed(1) + ' s').join(', ') || 'none');
  console.log('video:', mp4, `${(fs.statSync(mp4).size / 1e6).toFixed(1)} MB`);
})().catch((e) => { console.error(e); process.exit(1); });
