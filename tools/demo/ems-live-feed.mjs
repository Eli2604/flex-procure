// A pretend site hub for the EMS demo: pushes "live" readings for the Antwerpen brewhouse
// (EMS fixture site 9003) every 10 s, the way a real hub does, so the site page's live tiles
// and site view show numbers in the video. Dummy values only, shaped by the time of day.
//
//   node tools/demo/ems-live-feed.mjs [api-url]          (default http://127.0.0.1:3171)
//
// It also answers as the hub itself (a Home Assistant REST API on 127.0.0.1:3199), because the
// EMS asks the device directly whether it is online. ems-demo.sql links site 9003 to it.
import http from 'node:http';
const API = process.argv[2] || process.env.EMS_API || 'http://127.0.0.1:3171';
const PORT = Number(process.env.EMS_DEMO_HUB_PORT || 3199);
const HUB = `127.0.0.1:${PORT}`;
let soc = 62; // battery state of charge, %

const bell = (h, mid, width) => Math.exp(-(((h - mid) / width) ** 2));
const noise = (amp) => (Math.random() - 0.5) * 2 * amp;

function reading(now = new Date()) {
  const h = now.getHours() + now.getMinutes() / 60;
  const pv = Math.max(0, 34 * bell(h, 13, 2.6) + noise(1.2));                  // kW, 40 kWp roof
  const brewing = 38 + 14 * bell(h, 10, 3) + noise(2.5);                        // process load
  const hp = 9 + 4 * bell(h, 7, 2) + noise(0.8);                                // heat pump
  const cp = h > 7 && h < 18 ? 7.4 + noise(0.3) : 0;                           // forklift/van charger
  // Battery follows the optimiser's idea: charge on midday sun, discharge into the evening peak.
  const bess = h >= 11.5 && h < 14.5 ? 25 : h >= 17.5 && h < 20 ? -25 : 0;     // + = charging
  soc = Math.min(95, Math.max(10, soc + (bess * 10 / 3600) / 50 * 100));       // 50 kWh battery
  const grid = brewing + hp + cp + bess - pv;                                  // + = import
  const r = (x) => Math.round(x * 100) / 100;
  return {
    measured_kw: r(grid),
    timezone: 'Europe/Brussels',
    assets: [
      { name: 'PV-9003-1', power: r(pv) },
      { name: 'BESS-9003-1', power: r(bess), socPct: Math.round(soc) },
      { name: 'HP-9003-1', power: r(hp) },
      { name: 'CP-9003-1', power: r(cp) },
    ],
  };
}

let last = reading();
async function push() {
  const body = reading(); last = body;
  try {
    const res = await fetch(`${API}/power/live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-homey-id': HUB }, body: JSON.stringify(body) });
    if (!res.ok) console.warn(`[feed] ${res.status} ${await res.text()}`);
    else if (process.env.VERBOSE) console.log('[feed]', body.measured_kw, 'kW');
  } catch (e) { console.warn('[feed]', e.message); }
}
// The hub's own API, as far as the EMS asks it: a Home Assistant REST API with one sensor
// (the grid connection's power in kW). A Home Assistant link keeps the site cloud-optimised,
// so the EMS's own day-ahead optimiser stays available in the video.
http.createServer((req, res) => {
  const sensor = { entity_id: 'sensor.grid_power', state: String(last.measured_kw), last_updated: new Date().toISOString(),
    attributes: { unit_of_measurement: 'kW', friendly_name: 'Grid connection power', device_class: 'power' } };
  res.setHeader('Content-Type', 'application/json');
  if (/^\/api\/states\/?$/.test(req.url)) return res.end(JSON.stringify([sensor]));
  if (/^\/api\/states\//.test(req.url)) return res.end(JSON.stringify(sensor));
  res.end(JSON.stringify({ message: 'API running.' }));
}).listen(PORT, '127.0.0.1');
console.log(`[feed] pushing live readings for ${HUB} to ${API} every 10 s (Ctrl+C to stop)`);
await push();
setInterval(push, 10_000);
