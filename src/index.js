// One image, three roles (CONTRACTS_ROLE): web | worker | mcp | all.
import fs from 'node:fs/promises';
import { config } from './config.js';
import { initDb, AppUser } from './db/models.js';
import { hashPassword } from './web/auth.js';

await fs.mkdir(`${config.dataDir}/docs`, { recursive: true });
const owner = config.role === 'web' || config.role === 'all';
await initDb({ owner });

// First boot: create the admin from CONTRACTS_ADMIN_EMAIL / _PASSWORD.
const adminEmail = process.env.CONTRACTS_ADMIN_EMAIL;
if (owner && adminEmail && process.env.CONTRACTS_ADMIN_PASSWORD && !(await AppUser.count())) {
  await AppUser.create({ email: adminEmail.toLowerCase(), name: 'Admin', roles: ['admin'], passwordHash: hashPassword(process.env.CONTRACTS_ADMIN_PASSWORD) });
  console.log(`[boot] created admin ${adminEmail}`);
}

const role = config.role;
if (role === 'web' || role === 'all') {
  const { createApp } = await import('./web/app.js');
  createApp().listen(config.port, () => console.log(`[web] listening on :${config.port}${config.basePath}`));
}
if (role === 'worker' || role === 'all') (await import('./jobs/worker.js')).startWorker();
if (role === 'mcp' || role === 'all') (await import('./mcp/server.js')).startMcp();

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
