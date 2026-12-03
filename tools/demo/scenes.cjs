// Full-screen animated scenes for the showcase video (record.cjs shows them with
// window.demoScene). Plain HTML + CSS/SVG animation; dummy content only.

const FONT = "font-family:'Hanken Grotesk',system-ui,sans-serif";

// 1. A document dropped into the customer's folder, picked up and filed.
const FOLDER = `
<style>
  .fs{position:absolute;inset:0;background:linear-gradient(135deg,#0B1740,#0E4A6B);display:grid;place-items:center;${FONT}}
  .fs h2{position:absolute;top:44px;left:0;right:0;text-align:center;margin:0;color:#fff;font:700 34px Sora,system-ui,sans-serif}
  .fs h2 span{color:#2EE6C8}
  .win{width:720px;background:#fff;border-radius:14px;box-shadow:0 30px 80px #0008;overflow:hidden;position:absolute;left:96px;top:140px}
  .bar{display:flex;align-items:center;gap:8px;padding:12px 16px;background:#F1F4F9;border-bottom:1px solid #E1E6EF;color:#4A5673;font-size:14px}
  .bar i{width:11px;height:11px;border-radius:50%;background:#E1E6EF;display:block}
  .bar b{margin-left:10px;color:#0E1A33;font-weight:600}.bar .nc{margin-left:auto;color:#0082C9;font-weight:700}
  .rows{padding:6px 0}.row{display:flex;align-items:center;gap:12px;padding:11px 18px;border-bottom:1px solid #F0F2F6;font-size:15px;color:#0E1A33}
  .row svg{width:22px;height:26px;flex:none}.row small{margin-left:auto;color:#7A86A1;font-size:13px}
  .row.new{background:#E3FAF5;opacity:0;animation:rowin .4s 1.7s forwards}
  @keyframes rowin{to{opacity:1}}
  .doc{position:absolute;left:640px;top:-170px;width:150px;padding:16px 12px 12px;background:#fff;border-radius:10px;box-shadow:0 18px 40px #0007;text-align:center;
    font:600 12px/1.3 'Hanken Grotesk',system-ui,sans-serif;color:#0E1A33;animation:drop 1.6s cubic-bezier(.5,0,.3,1) .2s forwards}
  .doc svg{width:46px;height:56px;display:block;margin:0 auto 8px}
  @keyframes drop{0%{transform:translate(0,0) rotate(8deg)}55%{transform:translate(-40px,330px) rotate(-3deg);opacity:1}85%{transform:translate(-300px,330px) scale(.55);opacity:1}100%{transform:translate(-330px,330px) scale(.4);opacity:0}}
  .steps{position:absolute;right:70px;top:150px;width:390px;display:flex;flex-direction:column;gap:12px}
  .st{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:12px 14px;color:#fff;opacity:0;transform:translateX(20px);animation:stin .5s forwards}
  .st b{display:block;color:#2EE6C8;font:600 15px Sora,system-ui,sans-serif;margin-bottom:2px}.st span{color:#D8E3F5;font-size:14px}
  .st:nth-child(1){animation-delay:2s}.st:nth-child(2){animation-delay:2.5s}.st:nth-child(3){animation-delay:1.8s}.st:nth-child(4){animation-delay:3.5s}
  @keyframes stin{to{opacity:1;transform:none}}
</style>
<div class="fs">
  <h2>Drop a document in the customer's folder. <span>That's it.</span></h2>
  <div class="win">
    <div class="bar"><i></i><i></i><i></i><b>Customers › Brouwerij De Kade › Inbox</b><span class="nc">Nextcloud</span></div>
    <div class="rows">
      ${[['Voltara factuur 2026-10.pdf', '28 Oct'], ['Helios Stroom - offerte De Kade.pdf', '5 Nov'], ['Zonnewerk - offerte PV 120 kWp.pdf', '18 Nov'], ['Mail Voltara - wijziging vaste vergoeding.eml', '24 Nov']]
        .map(([n, d]) => `<div class="row"><svg viewBox="0 0 22 26"><path d="M2 1h12l6 6v18H2z" fill="#F1F4F9" stroke="#AAB4C8"/><path d="M14 1v6h6" fill="none" stroke="#AAB4C8"/></svg>${n}<small>${d}</small></div>`).join('')}
      <div class="row new"><svg viewBox="0 0 22 26"><path d="M2 1h12l6 6v18H2z" fill="#FFE9E9" stroke="#E2475F"/><path d="M14 1v6h6" fill="none" stroke="#E2475F"/><text x="4" y="20" font-size="6" fill="#E2475F" font-weight="700">PDF</text></svg>Kraftwerk Systems - offerte WKK 200 kWe.pdf<small>just now</small></div>
    </div>
    <div class="doc"><svg viewBox="0 0 22 26"><path d="M2 1h12l6 6v18H2z" fill="#FFE9E9" stroke="#E2475F"/><path d="M14 1v6h6" fill="none" stroke="#E2475F"/><text x="4" y="20" font-size="6" fill="#E2475F" font-weight="700">PDF</text></svg>Kraftwerk Systems<br>offerte WKK 200 kWe</div>
  </div>
  <div class="steps">
    <div class="st"><b>Picked up</b><span>FleX Procure watches every customer's Inbox folder.</span></div>
    <div class="st"><b>Read by an LLM</b><span>Equipment quote · CHP (WKK) 200 kWe · €208,500 excl. VAT · valid until 28 Feb.</span></div>
    <div class="st"><b>Filed to the right site</b><span>Antwerpen brewhouse, matched on address and EAN.</span></div>
    <div class="st"><b>The right people told</b><span>Procurement and technical, in the app and by mail.</span></div>
  </div>
</div>`;

// 2. How it fits together: sources → LLM reader → FleX Procure ⇄ MCP ⇄ FleX EMS, with an
//    AI assistant and the EMS agents on the same MCP tools.
const T = (d) => +(d * 0.6).toFixed(2); // scene pace
const box = (x, y, w, h, title, lines, delay, accent = '#2EE6C8', fill = 'rgba(255,255,255,.07)') => `
  <g class="pop" style="animation-delay:${T(delay)}s">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${fill}" stroke="${accent}" stroke-opacity=".7" stroke-width="1.5"/>
    <text x="${x + w / 2}" y="${y + 34}" text-anchor="middle" class="bt">${title}</text>
    ${lines.map((l, i) => `<text x="${x + w / 2}" y="${y + 62 + i * 22}" text-anchor="middle" class="bl">${l}</text>`).join('')}
  </g>`;
const flow = (id, d, delay, color = '#2EE6C8', dur = 1.6) => `
  <path id="${id}" d="${d}" class="ln" style="animation-delay:${T(delay)}s" stroke="${color}"/>
  <circle r="5" fill="${color}" class="dot" style="animation-delay:${T(delay)}s"><animateMotion dur="${dur}s" begin="${T(delay)}s" repeatCount="indefinite"><mpath href="#${id}"/></animateMotion></circle>`;
const ARCH = `
<style>
  .ar{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 30%,#13306B,#0B1740 70%);${FONT}}
  .ar svg{width:100%;height:100%}
  .ar .h{fill:#fff;font:700 32px Sora,system-ui,sans-serif}.ar .h2{fill:#9FB3D9;font:16px 'Hanken Grotesk',system-ui,sans-serif}
  .ar .bt{fill:#fff;font:700 19px Sora,system-ui,sans-serif}.ar .bl{fill:#C9D6EE;font:14.5px 'Hanken Grotesk',system-ui,sans-serif}
  .ar .tag{fill:#0B1740;font:700 13px Sora,system-ui,sans-serif}
  .ar .pop{opacity:0;animation:pop .6s forwards}@keyframes pop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
  .ar .ln{fill:none;stroke-width:2;stroke-dasharray:6 7;opacity:0;animation:ln .5s forwards,dash 1.2s linear infinite}
  @keyframes ln{to{opacity:.85}}@keyframes dash{to{stroke-dashoffset:-26}}
  .ar .dot{opacity:0;animation:ln .3s forwards}
</style>
<div class="ar"><svg viewBox="0 0 1280 720">
  <text x="640" y="68" text-anchor="middle" class="h">How it works</text>
  <text x="640" y="96" text-anchor="middle" class="h2">An LLM reads, rules check, MCP connects, agents explain.</text>
  ${box(40, 160, 220, 76, 'Customer folder', ['Nextcloud Inbox'], 0.2)}
  ${box(40, 256, 220, 76, 'Web drop', ['PDF · Word · photo'], 0.35)}
  ${box(40, 352, 220, 76, 'E-mail', ['forwarded documents'], 0.5)}
  ${flow('a1', 'M260 198 C 300 198, 300 290, 330 290', 0.9)}${flow('a2', 'M260 294 L330 294', 1.0)}${flow('a3', 'M260 390 C 300 390, 300 298, 330 298', 1.1)}
  ${box(330, 214, 200, 160, 'LLM reader', ['Ollama (local)', 'or Claude', 'classifies & extracts'], 1.3, '#F0A04B')}
  ${flow('b1', 'M530 294 L600 294', 1.9, '#F0A04B')}
  ${box(600, 150, 270, 290, 'FleX Procure', ['compare offers', 'score every clause', 'verify invoices', 'budget vs actual', 'renewals & advice', 'rules, not guesses'], 2.1)}
  ${flow('c1', 'M870 260 L990 260', 2.8)}${flow('c2', 'M990 330 L870 330', 3.0, '#8FB8FF')}
  <g class="pop" style="animation-delay:1.62s"><rect x="895" y="276" width="70" height="38" rx="19" fill="#2EE6C8"/><text x="930" y="301" text-anchor="middle" class="tag">MCP</text></g>
  <text x="930" y="244" text-anchor="middle" class="bl pop" style="animation-delay:1.8s">new contract →</text>
  <text x="930" y="362" text-anchor="middle" class="bl pop" style="animation-delay:1.92s">← meter data, prices</text>
  ${box(990, 150, 250, 290, 'FleX EMS', ['measures every site', 'forecasts', 'optimises per ¼ hour', 'AI agents', 'its own MCP tools'], 2.4, '#8FB8FF')}
  ${box(430, 545, 420, 110, 'AI assistant', ['Open WebUI · Claude · EMS agents', 'ask either system in plain language'], 3.6, '#E7A6FF')}
  ${flow('d1', 'M600 545 C 600 500, 700 470, 735 440', 4.0, '#E7A6FF', 1.8)}
  ${flow('d2', 'M760 545 C 820 480, 1000 500, 1080 440', 4.2, '#E7A6FF', 1.8)}
  <text x="640" y="700" text-anchor="middle" class="h2 pop" style="animation-delay:2.76s">Self-hosted beside the EMS on a NAS · demo data</text>
</svg></div>`;

module.exports = { FOLDER, ARCH };
