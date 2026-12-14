// Postgres (postgres.js) connection for production: used by the Vercel function, the Node entry,
// `db:migrate` and the Workers entry. No node: imports here, so the Worker bundle stays small. On
// Workers, postgres.js picks its `workerd` build (TCP via cloudflare:sockets, `nodejs_compat`).
//
// Supabase: the app connects through the transaction pooler (Supavisor, port 6543). That is safe
// for everything we do: prepare:false (no named prepared statements, which a transaction pooler
// can't keep), every multi-statement unit is one transaction, and the per-user lock is the
// transaction-scoped pg_advisory_xact_lock (db/lock.ts). No session state (SET, LISTEN, session
// advisory locks, temp tables) is used anywhere. Migrations use the session pooler (5432) instead.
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

/** Supabase hosts (pooler `*.pooler.supabase.com`, direct `db.<ref>.supabase.co`). */
const isSupabaseHost = (host: string) => /(^|\.)supabase\.(com|co)$/i.test(host);

export function normalizeDatabaseUrl(databaseUrl: string): string {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid postgres:// URL'); // never echo the value (password)
  }
  for (const p of LIBPQ_ONLY) url.searchParams.delete(p);
  // Supabase's dashboard strings carry no sslmode, and postgres.js only uses TLS when asked.
  // Supabase accepts TLS on every endpoint, so never send the password in clear text there.
  if (isSupabaseHost(url.hostname) && !url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'require');
  return url.toString();
}

export interface PostgresOptions {
  /** Max connections. The Worker uses 1 per request; Node keeps a small pool. */
  max?: number;
}

export function createPostgres(databaseUrl: string, opts: PostgresOptions = {}) {
  // prepare:false keeps it compatible with transaction poolers (Supavisor, PgBouncer, Neon pooled).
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
