// Per-request serverless entry, shared by two platforms:
//  - Vercel (the documented deployment): apps/api/src/vercel.ts wraps `createWorker` for the
//    Node.js runtime, with Supabase Postgres through its transaction pooler.
//  - Cloudflare Workers (kept as an alternative, not deployed by default): this file's default
//    export, `wrangler dev` / `wrangler deploy` (see apps/api/wrangler.toml).
// The same Hono app as the Node entry (server.ts), with Postgres via postgres.js over TCP.
//
// Workers forbid sharing a socket between requests, so each request opens its own connection
// (max 1) and closes it once the response and any background work (learnedParams refresh, run
// through ctx.waitUntil) are done. Config is parsed once per isolate (env doesn't change).
// Migrations never run here: they are a release step (`npm run db:migrate`, see docs/HOSTING.md).
import { createApp, type AppDeps } from './app';
import { loadConfig, type Config } from './config';
import { createPostgres } from './db/postgres';
import type { Db } from './db/client';

/** Env vars + secrets (Vercel project env, or wrangler.toml [vars] / secrets / .dev.vars). */
export interface WorkerEnv {
  DATABASE_URL?: string;
  /** Migrations only (`npm run db:migrate`); the request path never uses it. */
  DIRECT_DATABASE_URL?: string;
  APP_ACCESS_TOKEN?: string;
  AUTH_MODE?: string;
  CORS_ORIGINS?: string;
  VISION_MODE?: string;
  ANTHROPIC_API_KEY?: string;
  VISION_MODEL?: string;
  VISION_EFFORT?: string;
  VISION_TIMEOUT_MS?: string;
  SCAN_DAILY_LIMIT?: string;
  SCAN_MAX_BYTES?: string;
  /** Local runs only: '1' permits AUTH_MODE=dev (no token). Never set it in a deployment. */
  ALLOW_DEV_AUTH?: string;
}

/** The subset of ExecutionContext the entry uses (kept structural so tests can fake it). */
export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface RequestDb {
  db: Db;
  kind: AppDeps['dbKind'];
  close: () => Promise<void>;
}

/** Opens the per-request database connection. Tests inject a PGlite-backed one. */
export type Connect = (config: Config) => RequestDb;

export const connectPostgres: Connect = (config) => {
  const { client, typedDb } = createPostgres(config.databaseUrl!, { max: 1 });
  return { db: typedDb, kind: 'postgres', close: () => client.end({ timeout: 5 }) };
};

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

export function createWorker(connect: Connect = connectPostgres) {
  let cached: { env: unknown; config: Config | Error } | undefined;

  function configFor(env: WorkerEnv): Config | Error {
    if (cached?.env === env) return cached.config;
    let config: Config | Error;
    try {
      config = loadConfig({ ...env, NODE_ENV: 'production' } as Record<string, unknown>);
      if (config.authMode === 'dev' && env.ALLOW_DEV_AUTH !== '1')
        config = new Error('AUTH_MODE=dev is refused on a deployment; use AUTH_MODE=token');
      else if (!config.databaseUrl) config = new Error('DATABASE_URL is not set');
    } catch (err) {
      // Zod issues name the variable, never its value.
      const issues = (err as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
      config = new Error(
        issues ? issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : 'Invalid configuration',
      );
    }
    cached = { env, config };
    return config;
  }

  return {
    async fetch(request: Request, env: WorkerEnv, ctx: WaitUntilContext): Promise<Response> {
      const config = configFor(env);
      if (config instanceof Error) {
        console.error(`[api] configuration error: ${config.message}`);
        return errorResponse(500, 'internal', 'Server is not configured');
      }
      const handle = connect(config);
      const background: Promise<unknown>[] = [];
      const app = createApp({
        db: handle.db,
        dbKind: handle.kind,
        config,
        background: (task) => void background.push(task),
      });
      try {
        return await app.fetch(request, env, ctx as never);
      } finally {
        // Close the connection only after the background work that still uses it.
        ctx.waitUntil(
          Promise.allSettled(background).then(() =>
            handle.close().catch((err: unknown) =>
              console.error('[api] closing the database connection failed:', err instanceof Error ? err.message : err),
            ),
          ),
        );
      }
    },
  };
}

export default createWorker();
