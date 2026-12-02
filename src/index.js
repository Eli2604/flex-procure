// One image, three roles (PROCURE_ROLE): web | worker | mcp | all.
import fs from 'node:fs/promises';
import { config } from './config.js';
import { initDb, AppUser } from './db/models.js';
import { hashPassword } from './web/auth.js';

await fs.mkdir(`${config.dataDir}/docs`, { recursive: true });
const owner = config.role === 'web' || config.role === 'all';
await initDb({ owner });
if (owner) {
  // Built-in categories, and the default document source from NEXTCLOUD_ROOT,
  // so an existing install keeps working until an admin changes Settings.
  const { seedCategories } = await import('./catalog/categories.js');
  await seedCategories();
  const { WatchFolder } = await import('./db/models.js');
  if (!(await WatchFolder.count())) await WatchFolder.create({ path: config.nextcloud.root, label: 'Customers (default)', mode: 'customers' });
}

// First boot: create the admin from PROCURE_ADMIN_EMAIL / _PASSWORD.
const adminEmail = process.env.PROCURE_ADMIN_EMAIL;
if (owner && adminEmail && process.env.PROCURE_ADMIN_PASSWORD && !(await AppUser.count())) {
  await AppUser.create({ email: adminEmail.toLowerCase(), name: 'Admin', roles: ['admin'], passwordHash: hashPassword(process.env.PROCURE_ADMIN_PASSWORD) });
  console.log(`[boot] created admin ${adminEmail}`);
}

// EMS link: verify the EMS schema still matches src/ems/schema.js (non-fatal).
const { checkEmsSchema } = await import('./ems/client.js');
const ems = await checkEmsSchema();
console.log(`[ems] ${ems.ok ? 'linked' : 'not linked'} — ${ems.reason}`);

const role = config.role;
if (role === 'web' || role === 'all') {
  const { createApp } = await import('./web/app.js');
  createApp().listen(config.port, () => console.log(`[web] listening on :${config.port}${config.basePath}`));
}
if (role === 'worker' || role === 'all') (await import('./jobs/worker.js')).startWorker();
if (role === 'mcp' || role === 'all') (await import('./mcp/server.js')).startMcp();

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
