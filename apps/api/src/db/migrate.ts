// `npm run db:migrate`: applies pending migrations to Postgres or, when no URL is set, to the
// PGlite data directory. Postgres target: DIRECT_DATABASE_URL when set (Supabase: the Session
// pooler, port 5432), else DATABASE_URL. Migrations should not go through a transaction pooler
// (Supabase port 6543): the release step wants one ordinary session from start to finish.
import { mkdirSync } from 'node:fs';
import { loadConfig, loadDotEnv } from '../config';
import { createDb } from './client';

loadDotEnv();
const config = loadConfig();
const databaseUrl = config.directDatabaseUrl ?? config.databaseUrl;
if (!databaseUrl && config.pgliteDataDir) mkdirSync(config.pgliteDataDir, { recursive: true });
const handle = await createDb({ databaseUrl, pgliteDataDir: config.pgliteDataDir });
const target =
  handle.kind === 'postgres'
    ? `Postgres (${config.directDatabaseUrl ? 'DIRECT_DATABASE_URL' : 'DATABASE_URL'})`
    : `PGlite (${config.pgliteDataDir ?? 'memory'})`;
try {
  await handle.migrate();
  console.log(`Migrations applied to ${target}`);
} finally {
  await handle.close();
}
