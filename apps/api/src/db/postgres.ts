// Postgres (postgres.js) connection for production: used by the Node entry, `db:migrate` and the
// Workers entry. No node: imports here, so the Worker bundle stays small. On Workers, postgres.js
// picks its `workerd` build (TCP via cloudflare:sockets, needs the `nodejs_compat` flag).
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { Db } from './client';
import * as schema from './schema';

/**
 * libpq-only URL parameters postgres.js would otherwise forward to the server as startup
 * parameters (and the server rejects). Neon's console adds `channel_binding=require` to the
 * connection strings it shows; TLS still comes from `sslmode=require`, which postgres.js honours.
 */
const LIBPQ_ONLY = ['channel_binding', 'gssencmode', 'sslcert', 'sslkey', 'sslrootcert', 'sslcrl', 'sslsni'];

export function normalizeDatabaseUrl(databaseUrl: string): string {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid postgres:// URL'); // never echo the value (password)
  }
  for (const p of LIBPQ_ONLY) url.searchParams.delete(p);
  return url.toString();
}

export interface PostgresOptions {
  /** Max connections. The Worker uses 1 per request; Node keeps a small pool. */
  max?: number;
}

export function createPostgres(databaseUrl: string, opts: PostgresOptions = {}) {
  // prepare:false keeps it compatible with poolers (Neon pooled endpoint / PgBouncer).
  const client = postgres(normalizeDatabaseUrl(databaseUrl), {
    max: opts.max ?? 5,
    prepare: false,
    // Fewer round trips per (short-lived) connection: our schema uses no custom types.
    fetch_types: false,
    connect_timeout: 15,
  });
  const db = drizzle(client, { schema });
  return { client, db, typedDb: db as unknown as Db };
}
