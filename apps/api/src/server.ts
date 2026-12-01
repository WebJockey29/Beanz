// Node entry: `npm run dev` (tsx watch) or `node dist/server.js` after `npm run build`.
import { mkdirSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig, loadDotEnv } from './config';
import { createDb } from './db/client';

loadDotEnv();
const config = loadConfig();
if (!config.databaseUrl && config.pgliteDataDir) mkdirSync(config.pgliteDataDir, { recursive: true });

const handle = await createDb(config);
if (config.migrateOnStart) await handle.migrate();

const app = createApp({ db: handle.db, dbKind: handle.kind, config });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  const where = handle.kind === 'postgres' ? 'Postgres' : `PGlite ${config.pgliteDataDir ?? '(in-memory)'}`;
  console.log(`[api] listening on http://localhost:${info.port} · db: ${where} · vision: ${config.visionMode}`);
});

const shutdown = () => {
  server.close();
  void handle.close().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
