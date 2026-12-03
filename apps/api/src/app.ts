import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { Config } from './config';
import type { Db } from './db/client';
import { errorJson, HttpError } from './errors';
import { auth, type AuthVars } from './middleware/auth';
import { bagRoutes, beanRoutes, shotRoutes } from './routes/entities';
import { healthRoutes } from './routes/health';
import { machineRoutes } from './routes/machines';
import { scanRoutes } from './routes/scan';
import { syncRoutes } from './routes/sync';
import type { VisionClient } from './vision/claude';

export interface AppDeps {
  db: Db;
  dbKind: 'pglite' | 'postgres';
  config: Config;
  /**
   * Runs non-essential work (the learnedParams refresh) after the response is sent. The Workers
   * entry passes `ctx.waitUntil`; when absent (Node, tests) the work is awaited before responding.
   */
  background?: (task: Promise<unknown>) => void;
  /** Overrides the Claude vision client built from config (tests inject one with a fake fetch). */
  vision?: VisionClient;
}

export type AppEnv = { Variables: AuthVars & { deps: AppDeps } };

export const API_VERSION = '0.1.0';

/**
 * Builds the Hono app. Runtime-agnostic: the Node entry (server.ts) and tests
 * inject the DB; the Workers entry (worker.ts) builds one per request.
 */
export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use('/api/*', cors({ origin: deps.config.corsOrigins, credentials: true, maxAge: 7200 }));
  app.use('/api/*', async (c, next) => {
    c.set('deps', deps);
    await next();
  });
  app.use('/api/*', auth(deps.config));

  app.route('/api/health', healthRoutes);
  app.route('/api/machines', machineRoutes);
  app.route('/api/beans', beanRoutes);
  app.route('/api/bags', bagRoutes);
  app.route('/api/shots', shotRoutes);
  app.route('/api/scan', scanRoutes);
  app.route('/api/sync', syncRoutes);

  app.notFound((c) => errorJson(c, 404, 'not_found', `No route for ${c.req.method} ${c.req.path}`));

  app.onError((err, c) => {
    if (err instanceof HttpError) return errorJson(c, err.status, err.code, err.message, err.details);
    if (err instanceof HTTPException) {
      const status = err.status;
      const code = status === 413 ? 'payload_too_large' : status === 401 ? 'unauthorized' : 'bad_request';
      return errorJson(c, status, code, err.message || 'Request failed');
    }
    console.error(`[api] ${c.req.method} ${c.req.path} failed:`, err instanceof Error ? err.message : err);
    return errorJson(c, 500, 'internal', 'Internal server error');
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
