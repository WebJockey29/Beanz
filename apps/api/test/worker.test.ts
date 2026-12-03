import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle } from '../src/db/client';
import { normalizeDatabaseUrl } from '../src/db/postgres';
import { createWorker, type WaitUntilContext, type WorkerEnv } from '../src/worker';
import { bagPush, beanPush, machinePush, shotPush } from './fixtures';

// The Workers entry with PGlite standing in for Neon (the real postgres.js path is exercised by
// `wrangler dev` against a local Postgres; see docs/HOSTING.md "Verify locally").
const TOKEN = 'test-owner-token-0123456789abcdefghijkl';
const env: WorkerEnv = {
  DATABASE_URL: 'postgresql://u:p@db.example/neondb?sslmode=require',
  APP_ACCESS_TOKEN: TOKEN,
  AUTH_MODE: 'token',
  CORS_ORIGINS: 'https://beanz.pages.dev',
  VISION_MODE: 'mock',
};

class FakeCtx implements WaitUntilContext {
  tasks: Promise<unknown>[] = [];
  waitUntil(p: Promise<unknown>) {
    this.tasks.push(p);
  }
  settle = () => Promise.all(this.tasks);
}

describe('Workers entry', () => {
  let handle: DbHandle;
  const events: string[] = [];
  beforeAll(async () => {
    handle = await createDb({});
    await handle.migrate();
  });
  afterAll(() => handle.close());

  const worker = () =>
    createWorker(() => ({
      db: handle.db,
      kind: 'postgres',
      close: async () => void events.push('close'),
    }));

  const call = async (w: ReturnType<typeof worker>, path: string, init: RequestInit = {}, e: WorkerEnv = env) => {
    const ctx = new FakeCtx();
    const headers = new Headers(init.headers);
    if (!headers.has('authorization')) headers.set('authorization', `Bearer ${TOKEN}`);
    if (init.body) headers.set('content-type', 'application/json');
    const res = await w.fetch(new Request(`https://api.test${path}`, { ...init, headers }), e, ctx);
    return { res, ctx };
  };

  it('serves the API, closes the connection after every request', async () => {
    const w = worker();
    events.length = 0;
    const { res, ctx } = await call(w, '/api/machines');
    expect(res.status).toBe(200);
    expect(ctx.tasks).toHaveLength(1);
    await ctx.settle();
    expect(events).toEqual(['close']);
  });

  it('requires the access token', async () => {
    const { res } = await call(worker(), '/api/machines', { headers: { authorization: 'Bearer nope' } });
    expect(res.status).toBe(401);
  });

  it('runs the learnedParams refresh after the response via waitUntil, then closes', async () => {
    const w = worker();
    const m = machinePush();
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    await (await call(w, '/api/sync', { method: 'POST', body: JSON.stringify({ cursor: null, changes: { machines: [m], beans: [bean], bags: [bag] } }) })).ctx.settle();

    events.length = 0;
    const { res, ctx } = await call(w, '/api/shots', {
      method: 'POST',
      body: JSON.stringify(shotPush(bag.id, m.id, { deletedAt: undefined })),
    });
    expect(res.status).toBe(201);
    expect(events).toEqual([]); // connection still open: the refresh is pending in waitUntil
    await ctx.settle();
    expect(events).toEqual(['close']);
    const got = await call(w, `/api/machines/${m.id}`);
    expect(((await got.res.json()) as { learnedParams: unknown }).learnedParams).not.toBeNull();
  });

  it('fails closed on bad configuration without leaking values', async () => {
    const devMode = await call(worker(), '/api/machines', {}, { ...env, AUTH_MODE: 'dev' });
    expect(devMode.res.status).toBe(500);
    const noDb = await call(worker(), '/api/health', {}, { ...env, DATABASE_URL: undefined });
    expect(noDb.res.status).toBe(500);
    const shortToken = await call(worker(), '/api/health', {}, { ...env, APP_ACCESS_TOKEN: 'short' });
    expect(shortToken.res.status).toBe(500);
    expect(JSON.stringify(await shortToken.res.json())).not.toContain('short');
    // Local wrangler dev may opt in to dev auth explicitly.
    const local = await call(worker(), '/api/machines', { headers: { authorization: '' } }, { ...env, AUTH_MODE: 'dev', ALLOW_DEV_AUTH: '1' });
    expect(local.res.status).toBe(200);
  });
});

describe('normalizeDatabaseUrl', () => {
  it('keeps sslmode, drops libpq-only params Neon adds (channel_binding)', () => {
    const url = normalizeDatabaseUrl(
      'postgresql://neondb_owner:secret@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
    );
    expect(url).toBe('postgresql://neondb_owner:secret@ep-cool-name-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require');
  });
  it('never echoes an invalid URL', () => {
    expect(() => normalizeDatabaseUrl('not a url secret')).toThrow('DATABASE_URL is not a valid postgres:// URL');
  });
});
