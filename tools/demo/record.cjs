// Records the LinkedIn showcase video from the DEMO stack (dummy data only), with captions,
// a visible cursor and title cards, then encodes it to MP4. Same technique as Nourish's
// recorder: DevTools screencast frames → ffmpeg in a container (no ffmpeg on the host).
//
//   bash tools/demo/up.sh down; bash tools/demo/up.sh       # fresh dummy data (the video accepts an offer)
//   node tools/demo/record.cjs <output folder> [ems-url]
//
// ems-url (optional): an EMS web container serving its public product pages, for the
// short EMS glance — e.g.  docker run -d --rm --name ems-glance -p 127.0.0.1:3199:3000
//   -e DB_HOST=127.0.0.1 -e EMS_MODE=cloud ghcr.io/eli2604/ems-web:latest   → http://127.0.0.1:3199
// Those pages need no database and show no customer data. Without it the glance is a card.
// Playwright: `npm install playwright@1.49.1` in a scratch folder and set PLAYWRIGHT=<that folder>/node_modules/playwright.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');

const OUT = path.resolve(process.argv[2] || 'demo-video'); const EMS = process.argv[3] || null;
const APP = process.env.DEMO_URL || 'http://localhost:3160';
const W = 1280; const H = 720;
fs.mkdirSync(OUT, { recursive: true });

// Captions, cursor and cards in the FleX palette (navy + teal), injected into every page.
const OVERLAY = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
  #demo-cap{position:fixed;right:28px;bottom:26px;z-index:99999;max-width:520px;background:rgba(11,23,64,.94);color:#fff;border-radius:14px;padding:14px 18px;font:15px/1.45 'Hanken Grotesk',system-ui,sans-serif;box-shadow:0 12px 40px #0006;opacity:0;transform:translateY(10px);transition:all .45s;border-left:4px solid #2EE6C8}
  #demo-cap.on{opacity:1;transform:none}#demo-cap b{display:block;font:700 18px Sora,system-ui,sans-serif;margin-bottom:3px;color:#2EE6C8}
  #demo-cur{position:fixed;z-index:100000;width:22px;height:22px;border-radius:50%;background:rgba(46,230,200,.35);border:2px solid #0B8F7D;pointer-events:none;left:640px;top:360px;transition:left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1),transform .15s}
  #demo-cur.down{transform:scale(.7)}
  #demo-card{position:fixed;inset:0;z-index:100001;background:linear-gradient(135deg,#0B1740,#0E4A6B);color:#fff;display:grid;place-items:center;text-align:center;font-family:Sora,system-ui,sans-serif;transition:opacity .6s}
  #demo-card h1{font-size:60px;margin:0;letter-spacing:-.01em}#demo-card h1 .x{color:#2EE6C8}#demo-card p{font:21px/1.5 'Hanken Grotesk',system-ui,sans-serif;margin:14px 0 0;color:#D8E3F5}
  #demo-card small{display:block;margin-top:26px;font:14px 'Hanken Grotesk',system-ui,sans-serif;opacity:.8}#demo-card img{width:84px;height:84px;margin-bottom:18px}\`;
  const cap = document.createElement('div'); cap.id = 'demo-cap'; const cur = document.createElement('div'); cur.id = 'demo-cur';
  const add = () => { document.head.appendChild(css); document.body.appendChild(cap); document.body.appendChild(cur); };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
  window.demoCaption = (t, s) => { cap.classList.remove('on'); setTimeout(() => { cap.innerHTML = t ? '<b>' + t + '</b>' + (s || '') : ''; if (t) cap.classList.add('on'); }, 250); };
  window.demoCard = (h, p, small, icon) => { let c = document.getElementById('demo-card'); if (!h) { if (c) { c.style.opacity = 0; setTimeout(() => c.remove(), 650); } return; }
    if (!c) { c = document.createElement('div'); c.id = 'demo-card'; document.body.appendChild(c); } c.style.opacity = 1;
    c.innerHTML = '<div>' + (icon ? '<img src="' + icon + '" alt="">' : '') + '<h1>' + h + '</h1><p>' + p + '</p>' + (small ? '<small>' + small + '</small>' : '') + '</div>'; };
  window.demoCursor = (x, y, down) => { cur.style.left = (x - 11) + 'px'; cur.style.top = (y - 11) + 'px'; cur.classList.toggle('down', !!down); };
})();`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-GB', colorScheme: 'light' });
  await context.addInitScript(OVERLAY);
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept()); // the "Accept this offer?" confirmation
  const FR = path.join(OUT, 'frames'); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR, { recursive: true });
  const frames = []; const cdp = await context.newCDPSession(page);
  cdp.on('Page.screencastFrame', async (f) => {
    const name = `f${String(frames.length).padStart(5, '0')}.jpg`;
    fs.writeFileSync(path.join(FR, name), Buffer.from(f.data, 'base64')); frames.push({ name, t: f.metadata.timestamp });
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  const wait = (ms) => page.waitForTimeout(ms);
  const cap = (t, s) => page.evaluate(([a, b]) => window.demoCaption(a, b), [t, s || '']);
  const card = (h, p, small) => page.evaluate(([a, b, c, i]) => window.demoCard(a, b, c, i), [h, p, small || '', `${APP}/icon.svg`]);
  const point = async (sel, click = true) => {
    const loc = page.locator(sel).first(); await loc.scrollIntoViewIfNeeded().catch(() => {});
    const box = await loc.boundingBox(); if (!box) { console.warn('not found:', sel); return; }
    const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    await page.evaluate(([a, b]) => window.demoCursor(a, b), [x, y]); await wait(800);
    if (click) { await page.evaluate(([a, b]) => window.demoCursor(a, b, true), [x, y]); await wait(150); await loc.click(); await page.evaluate(([a, b]) => window.demoCursor(a, b), [x, y]); }
  };
  const scrollTo = (y) => page.evaluate((v) => window.scrollTo({ top: v, behavior: 'smooth' }), y);

  // Sign in before recording starts.
  await page.goto(APP); await page.waitForSelector('#login');
  await page.fill('input[name=email]', 'demo@flexprocure.example'); await page.fill('input[name=password]', 'demo-showcase');
  await page.click('#login button'); await page.waitForSelector('.kpi'); await wait(500);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

  // 0. Title
  await card('Fle<span class="x">X</span> Procure', 'Contracts, offers and invoices —<br>checked against your real energy data.', 'A companion to the FleX EMS · shown with demo data');
  await wait(4200); await card(null); await wait(800);

  // 1. Overview across all customers
  await cap('Every energy contract in one place', 'Open offers, notice deadlines and invoices that don\'t add up — across all customers.');
  await wait(4200);

  // 2. Scope on the left
  await cap('Pick a site, every page follows', 'Utility and site on the left; the pages are tabs.');
  await point('#utilNav a[title="Electricity"]'); await wait(900);
  await point('#siteNav a.site[title="Gent – production"]'); await wait(2400);

  // 3. Documents
  await point('#nav a[data-page="documents"]'); await wait(700);
  await cap('Drop it, and it\'s read', 'PDF, Word or a photo — here or in the customer\'s Nextcloud folder. Classified, extracted and filed by AI (local Ollama or Claude).');
  await wait(4200);
  await point('.chips a.chip[href*="type=offer"]'); await wait(2600);

  // 4. Offer comparison
  await point('#nav a[data-page="offers"]'); await wait(900);
  await cap('Offers compared on this site\'s own volume', 'Priced on the consumption the EMS measured, scored on price, contract risk and supplier service.');
  await wait(4500);
  await scrollTo(520); await wait(1200);
  await cap('Offers through time', 'A re-issued offer replaces the earlier one from the same supplier.');
  await wait(3500); await scrollTo(0); await wait(700);

  // 5. Clause review of the cheapest-looking offer
  await point('a[href^="#/contract"]:has-text("Nordwind Power")'); await wait(1000);
  await cap('Cheapest isn\'t safest', 'Every clause scored from the customer\'s side — take-or-pay, exit fees, tacit renewal — with what to ask for.');
  await page.locator('h2:has-text("Clause review")').scrollIntoViewIfNeeded(); await wait(5500);

  // 6. Accept the best offer → the EMS gets the contract
  await page.goBack(); await wait(1200); await scrollTo(0);
  await point('a[href^="#/contract"]:has-text("Helios Stroom")'); await wait(1000);
  await cap('Accept → the EMS knows', 'Accepting writes the new contract into the EMS for this site, so it optimises and prices with it from day one.');
  await wait(1500);
  await point('#emsAct'); await wait(3200);
  await cap('Recorded in the EMS', 'Created over the EMS\'s own MCP interface, within the customer\'s organisation and roles.');
  await wait(3500);

  // 7. Invoices, line by line
  await point('#nav a[data-page="invoices"]'); await wait(900);
  await cap('Invoices as results, not a pile', 'Every line checked against the contract and the meter data in the EMS.');
  await wait(2200);
  await point('.chips a.chip:has-text("Differs")'); await wait(1500);
  await point('a:has-text("VOL-26-0008")'); await wait(1200);
  await cap('Billed 12% more than the meter measured', 'An estimated reading, caught line by line — with the amount to claim back.');
  await page.locator('#lines').scrollIntoViewIfNeeded(); await wait(5000);

  // 8. Budget
  await point('#nav a[data-page="budget"]'); await wait(1200);
  await cap('Budget vs actual, explained', 'What usage and market prices added — not just a red number.');
  await wait(4200);
  await point('.seg a:has-text("Volume")'); await wait(1200);
  await cap('Volume vs what is contracted', 'Measured by the EMS, against the contract\'s volume and its tolerance band.');
  await wait(4200);

  // 9. Renewals + advice
  await point('#nav a[data-page="renewals"]'); await wait(900);
  await cap('No silent renewals', 'Notice deadlines from every contract, reminded to the right people by mail and in the EMS.');
  await wait(4000);
  await point('#nav a[data-page="recommendations"]'); await wait(1000);
  await cap('Procurement advice', 'From the EMS: market forwards, the site\'s measured profile and planned investments like solar.');
  await wait(4500); await cap(null);

  // 10. A glance at the EMS
  if (EMS) {
    await card('+ the FleX EMS', 'The energy system that measures, forecasts and optimises every site —<br>and gives FleX Procure the numbers to check every euro.', '');
    await wait(3600);
    await page.goto(`${EMS}/why`); await wait(1200);
    await cap('The EMS side', 'Plans solar, storage, charging and heat against real prices, and shows its working.');
    await wait(4200);
    await page.goto(`${EMS}/for/buildings`); await wait(1000); await scrollTo(380); await wait(3800);
    await cap(null);
  } else {
    await card('+ the FleX EMS', 'Measured energy, market prices and site plans come from the EMS —<br>FleX Procure turns them into better contracts.', ''); await wait(4500);
  }

  // 11. MCP + close
  await card('Ask it, too', '“Which invoices differ this month?” · “When must we cancel Voltara?”<br>Every screen is also an MCP tool for your AI assistant.', 'Open WebUI · Claude · any MCP client');
  await wait(4800);
  await card('Fle<span class="x">X</span> Procure', 'Contract registration · offer comparison · clause risk ·<br>invoice verification · budgets · renewals · advice', 'Node.js · MariaDB · Ollama / Claude · Nextcloud · MCP · self-hosted on a NAS · demo data');
  await wait(5000);

  await cdp.send('Page.stopScreencast'); await context.close(); await browser.close();
  // Each frame lasts until the next one arrived (the screencast only sends changed frames).
  const lines = []; frames.forEach((f, i) => { const next = frames[i + 1]; lines.push(`file 'frames/${f.name}'`, `duration ${(next ? Math.max(0.001, next.t - f.t) : 2).toFixed(3)}`); });
  lines.push(`file 'frames/${frames[frames.length - 1].name}'`);
  fs.writeFileSync(path.join(OUT, 'frames.txt'), lines.join('\n'));
  execFileSync('docker', ['run', '--rm', '-v', `${OUT}:/work`, '-w', '/work', 'linuxserver/ffmpeg:version-7.1-cli', '-y', '-f', 'concat', '-safe', '0', '-i', 'frames.txt',
    '-vf', `fps=30,format=yuv420p,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=white`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', 'flex-procure-linkedin.mp4'], { stdio: 'ignore' });
  const mp4 = path.join(OUT, 'flex-procure-linkedin.mp4');
  console.log('frames:', frames.length, '| seconds:', (frames[frames.length - 1].t - frames[0].t).toFixed(1));
  console.log('video:', mp4, `${(fs.statSync(mp4).size / 1e6).toFixed(1)} MB`);
})().catch((e) => { console.error(e); process.exit(1); });
