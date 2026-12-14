import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildVercelOutput, NODE_RUNTIME } from '../build-vercel.mjs';
import { createDb, type DbHandle } from '../src/db/client';
import { normalizeDatabaseUrl } from '../src/db/postgres';
import { createVercelHandler, toNodeListener } from '../src/vercel';
import type { WorkerEnv } from '../src/worker';
import { resolveRoute } from '../vercel/routes.mjs';
import { bagPush, beanPush, machinePush, shotPush } from './fixtures';

// The Vercel Function entry with PGlite standing in for Supabase. The real postgres.js path
// through a transaction pooler is checked with `npm run preview:vercel` + scripts/smoke.mjs
// against Postgres behind PgBouncer (docs/HOSTING.md "Verify locally", CI job vercel-smoke).
const TOKEN = 'test-owner-token-0123456789abcdefghijkl';
const env: WorkerEnv = {
  DATABASE_URL: 'postgresql://postgres.abcdefghijklmnop:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres',
  APP_ACCESS_TOKEN: TOKEN,
  AUTH_MODE: 'token',
  VISION_MODE: 'mock',
};
const authed = (init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${TOKEN}`);
  if (init.body) headers.set('content-type', 'application/json');
  return { ...init, headers };
};

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

describe('Vercel Function entry', () => {
  let handle: DbHandle;
  const events: string[] = [];
  beforeAll(async () => {
    handle = await createDb({});
    await handle.migrate();
  });
  afterAll(() => handle.close());
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT];
  });

  const connect = () => ({
    db: handle.db,
    kind: 'postgres' as const,
    close: async () => void events.push('close'),
  });

  async function seedBag(handler: (r: Request) => Promise<Response>) {
    const m = machinePush();
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    const res = await handler(
      new Request('https://beanz.vercel.app/api/sync', authed({ method: 'POST', body: JSON.stringify({ cursor: null, changes: { machines: [m], beans: [bean], bags: [bag] } }) })),
    );
    expect(res.status).toBe(200);
    return { m, bag };
  }

  it('serves /api with a real Request and closes the connection before answering (no platform waitUntil)', async () => {
    const handler = createVercelHandler({ connect, env });
    events.length = 0;
    const res = await handler(new Request('https://beanz.vercel.app/api/machines', authed()));
    expect(res.status).toBe(200);
    expect(events).toEqual(['close']);
    const anon = await handler(new Request('https://beanz.vercel.app/api/machines'));
    expect(anon.status).toBe(401);
  });

  it('inside a Vercel invocation, the learnedParams refresh and the close go to waitUntil', async () => {
    const tasks: Promise<unknown>[] = [];
    (globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] = { get: () => ({ waitUntil: (p: Promise<unknown>) => tasks.push(p) }) };
    const handler = createVercelHandler({ connect, env });
    const { m, bag } = await seedBag(handler);
    await Promise.all(tasks.splice(0));

    events.length = 0;
    const res = await handler(
      new Request('https://beanz.vercel.app/api/shots', authed({ method: 'POST', body: JSON.stringify(shotPush(bag.id, m.id, { deletedAt: undefined })) })),
    );
    expect(res.status).toBe(201);
    expect(tasks).toHaveLength(1);
    expect(events).toEqual([]); // still open: the refresh runs after the response
    await Promise.all(tasks);
    expect(events).toEqual(['close']);
    const got = await handler(new Request(`https://beanz.vercel.app/api/machines/${m.id}`, authed()));
    expect(((await got.json()) as { learnedParams: unknown }).learnedParams).not.toBeNull();
  });

  it('fails closed when not configured (no DATABASE_URL, or AUTH_MODE=dev on a deployment)', async () => {
    const noDb = await createVercelHandler({ connect, env: { ...env, DATABASE_URL: undefined } })(new Request('https://x/api/health'));
    expect(noDb.status).toBe(500);
    expect(await noDb.json()).toEqual({ error: { code: 'internal', message: 'Server is not configured' } });
    const dev = await createVercelHandler({ connect, env: { ...env, AUTH_MODE: 'dev' } })(new Request('https://x/api/machines'));
    expect(dev.status).toBe(500);
  });

  describe('as a Node (req, res) listener (what the Vercel Node.js launcher calls)', () => {
    let server: Server;
    let base: string;
    beforeAll(async () => {
      server = createServer(toNodeListener(createVercelHandler({ connect, env })));
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((r) => server.close(() => r())));

    it('keeps the original /api path, query and JSON bodies', async () => {
      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(200);
      expect(((await health.json()) as { db: string }).db).toBe('postgres');

      const m = machinePush();
      const sync = await fetch(`${base}/api/sync`, authed({ method: 'POST', body: JSON.stringify({ cursor: null, changes: { machines: [m] } }) }));
      expect(sync.status).toBe(200);
      expect(((await sync.json()) as { accepted: { machines: string[] } }).accepted.machines).toContain(m.id);

      const list = await fetch(`${base}/api/machines?limit=1`, authed());
      expect(list.status).toBe(200);
      const missing = await fetch(`${base}/api/nope`, authed());
      expect(missing.status).toBe(404);
      expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('not_found');
    });
  });
});

describe('Vercel build output (Build Output API v3)', () => {
  let outDir: string;
  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'beanz-vercel-'));
    await buildVercelOutput({ outDir, webDist: null, region: 'fra1', quiet: true, sourcemap: false });
  }, 60_000);
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it('writes a Node.js function config Vercel can run', () => {
    const vc = JSON.parse(readFileSync(join(outDir, 'functions/api.func/.vc-config.json'), 'utf8'));
    expect(vc).toMatchObject({ runtime: NODE_RUNTIME, handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, regions: ['fra1'], maxDuration: 90 });
    expect(NODE_RUNTIME).toMatch(/^nodejs\d+\.x$/);
    const config = JSON.parse(readFileSync(join(outDir, 'config.json'), 'utf8'));
    expect(config.version).toBe(3);
  });

  it('the bundle loads on its own and answers through its default (req, res) export', async () => {
    const fn = join(outDir, 'functions/api.func/index.mjs');
    expect(existsSync(fn)).toBe(true);
    const code = readFileSync(fn, 'utf8');
    expect(code).not.toMatch(/from ["']@electric-sql\/pglite["']/);
    // Only waitUntil from @vercel/functions, not its OIDC/cache barrel (jose, execa, ws).
    expect(code).toContain('@vercel/request-context');
    expect(code).not.toMatch(/node_modules\/(@vercel\/oidc|execa|jose)\//);
    const listener = (await import(pathToFileURL(fn).href)).default as RequestListener;
    expect(typeof listener).toBe('function');
    // This test process has no DATABASE_URL / token: the function must fail closed, as JSON.
    const server = createServer(listener);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: { code: 'internal', message: 'Server is not configured' } });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('Vercel routes', () => {
  const files = new Set(['/index.html', '/sw.js', '/assets/index-abc.js', '/favicon.svg', '/manifest.webmanifest']);
  const has = (p: string) => files.has(p);

  it('sends every /api path to the function, never to the app shell', () => {
    for (const p of ['/api', '/api/', '/api/machines', '/api/machines/123', '/api/no-such-route'])
      expect(resolveRoute(p, has).kind, p).toBe('function');
    // A static file can't shadow the API.
    expect(resolveRoute('/api/health', (p) => p === '/api/health' || has(p)).kind).toBe('function');
  });

  it('serves static files, and the app shell for SPA deep links', () => {
    expect(resolveRoute('/', has)).toMatchObject({ kind: 'static', path: '/index.html' });
    expect(resolveRoute('/favicon.svg', has)).toMatchObject({ kind: 'static', path: '/favicon.svg' });
    expect(resolveRoute('/beans/123', has)).toMatchObject({ kind: 'static', path: '/index.html' });
    expect(resolveRoute('/settings', has)).toMatchObject({ kind: 'static', path: '/index.html' });
    expect(resolveRoute('/apiary', has)).toMatchObject({ kind: 'static', path: '/index.html' });
  });

  it('caches hashed assets for a year, revalidates the service worker and the shell', () => {
    expect(resolveRoute('/assets/index-abc.js', has).headers['cache-control']).toContain('immutable');
    expect(resolveRoute('/sw.js', has).headers['cache-control']).toContain('must-revalidate');
    expect(resolveRoute('/index.html', has).headers['cache-control']).toContain('must-revalidate');
  });
});

describe('Supabase connection strings', () => {
  it('adds sslmode=require to Supabase hosts that lack it, and leaves an explicit choice alone', () => {
    expect(normalizeDatabaseUrl('postgresql://postgres.ref:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres')).toBe(
      'postgresql://postgres.ref:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require',
    );
    expect(normalizeDatabaseUrl('postgresql://postgres:pw@db.abcdefghijkl.supabase.co:5432/postgres?sslmode=verify-full')).toContain(
      'sslmode=verify-full',
    );
    expect(normalizeDatabaseUrl('postgres://beanz:beanz@127.0.0.1:5432/beanz')).toBe('postgres://beanz:beanz@127.0.0.1:5432/beanz');
    expect(normalizeDatabaseUrl('postgres://u:p@notsupabase.com.evil.example/db')).not.toContain('sslmode');
  });
});
