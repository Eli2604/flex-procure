// A stand-in EMS for the showcase: the same MCP tools FleX Procure calls on the real
// EMS, answering with the dummy sites and measurements in data.mjs. Never point this
// at a real deployment; it exists so a video can show the link without real data.
//   node tools/demo/demo-ems.mjs      (listens on :3146, token in data.mjs)
import { startFakeEms } from '../../test/fakeEmsMcp.mjs';
import { SITES, PERIOD_COSTS, FORWARDS, SUBCONTRACTORS, TOKEN } from './data.mjs';

const ems = await startFakeEms({
  token: TOKEN, sites: structuredClone(SITES), periodCosts: PERIOD_COSTS, forwards: FORWARDS, subcontractors: SUBCONTRACTORS,
  host: '0.0.0.0', port: Number(process.env.PORT || 3146),
});
console.log(`[demo-ems] ${ems.url} — ${SITES.length} dummy sites`);
setInterval(() => {
  const writes = ems.calls.filter((c) => ['create_site', 'add_site_energy_contract', 'raise_notification'].includes(c.name));
  if (writes.length) console.log(`[demo-ems] writes so far: ${writes.map((c) => c.name).join(', ')}`);
}, 60_000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
