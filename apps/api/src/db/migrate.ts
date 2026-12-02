// `npm run db:migrate`: applies pending migrations to DATABASE_URL (Postgres)
// or, when unset, to the PGlite data directory.
import { mkdirSync } from 'node:fs';
import { loadConfig, loadDotEnv } from '../config';
import { createDb } from './client';

loadDotEnv();
const config = loadConfig();
if (!config.databaseUrl && config.pgliteDataDir) mkdirSync(config.pgliteDataDir, { recursive: true });
const handle = await createDb(config);
const target = handle.kind === 'postgres' ? 'Postgres (DATABASE_URL)' : `PGlite (${config.pgliteDataDir ?? 'memory'})`;
try {
  await handle.migrate();
  console.log(`Migrations applied to ${target}`);
} finally {
  await handle.close();
}
