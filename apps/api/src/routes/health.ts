import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import type { HealthResponse } from '@beanz/shared';
import { API_VERSION, type AppEnv } from '../app';
import { HttpError } from '../errors';

export const healthRoutes = new Hono<AppEnv>().get('/', async (c) => {
  const { db, dbKind, config } = c.get('deps');
  try {
    await db.execute(sql`select 1`);
  } catch {
    throw new HttpError(503, 'service_unavailable', 'Database unavailable');
  }
  const body: HealthResponse = {
    status: 'ok',
    version: API_VERSION,
    db: dbKind,
    visionMode: config.visionMode,
    scanReady: config.visionMode === 'mock' || !!config.anthropicApiKey,
    time: new Date().toISOString(),
  };
  return c.json(body);
});
