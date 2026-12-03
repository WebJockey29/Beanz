// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient, type ApiClient } from '@beanz/shared';
import { getMeta, openBeanzDb, type Db } from '../src/data/db';
import { createBean, createMachine, createShot, deleteRecord, openBag, updateMachine, writeRecord } from '../src/data/repo';
import { SyncEngine } from '../src/data/sync-engine';

/**
 * The web sync engine against the REAL API (Hono app + in-memory PGlite, via app.request),
 * one scenario per rule in docs/CONTRACTS.md §4 "How a client syncs".
 *
 * apps/api is loaded by a computed path so the web typecheck doesn't pull API sources in.
 */
type Fetch = typeof fetch;
let appFetch: Fetch;
let closeDb: () => Promise<void>;

beforeAll(async () => {
  const api = (p: string) => new URL(`../../api/src/${p}`, import.meta.url).pathname;
  const { createApp } = await import(/* @vite-ignore */ api('app.ts'));
  const { testConfig } = await import(/* @vite-ignore */ api('config.ts'));
  const { createDb } = await import(/* @vite-ignore */ api('db/client.ts'));
  const handle = await createDb({});
  await handle.migrate();
  const app = createApp({ db: handle.db, dbKind: handle.kind, config: testConfig({}) });
  appFetch = ((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(app.request(String(input), init))) as Fetch;
  closeDb = () => handle.close();
}, 60_000);

afterAll(async () => {
  await closeDb?.();
});

let dbCount = 0;
const freshDb = () => openBeanzDb(`beanz-test-${++dbCount}`);

/** API client with hooks: count requests, intercept the body, inject failures. */
function client(hooks: { before?: (body: { changes: Record<string, unknown[]> }) => Response | void | Promise<Response | void>; after?: () => Promise<void> } = {}) {
  const stats = { requests: 0, maxConcurrent: 0, concurrent: 0, sizes: [] as number[] };
  const api: ApiClient = createApiClient({
    baseUrl: 'http://test',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      stats.requests++;
      stats.concurrent++;
      stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.concurrent);
      try {
        const body = JSON.parse(String(init?.body ?? '{}'));
        stats.sizes.push(Object.values(body.changes ?? {}).reduce((n: number, a) => n + (a as unknown[]).length, 0));
        const injected = await hooks.before?.(body);
        if (injected) return injected;
        const res = await appFetch(input, init);
        await hooks.after?.();
        return res;
      } finally {
        stats.concurrent--;
      }
    }) as Fetch,
  });
  return { api, stats };
}

const BE = { name: 'Barista Express', scaleMin: 1, scaleMax: 16, secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 } };

async function tree(db: Db, shots = 3) {
  const m = await createMachine(db, BE);
  const bean = await createBean(db, { name: 'Test bean', roastLevel: 'medium' });
  const bag = await openBag(db, bean.id, m.id);
  const ids: string[] = [];
  for (let i = 0; i < shots; i++) ids.push((await createShot(db, { bagId: bag.id, machineId: m.id, grindSetting: 5, doseG: 18, yieldG: 36, timeS: 27, feedbackTags: [], rating: null, notes: null, predictedSetting: 5, predictedTime: 27 })).id);
  return { m, bean, bag, ids };
}

describe('SyncEngine (CONTRACTS §4) against the real API', () => {
  it('pushes a new tree parents-first, empties the outbox, saves the cursor; a fresh device pulls it all', async () => {
    const a = await freshDb();
    const { m, bag, ids } = await tree(a);
    expect(await a.count('outbox')).toBe(6);
    const { api } = client();
    const r = await new SyncEngine(a, api).run();
    expect(r).toMatchObject({ ok: true, accepted: 6 });
    expect(await a.count('outbox')).toBe(0);
    expect(await getMeta(a, 'cursor')).toMatch(/^\d+$/);
    // Server versions replaced the local copies (server timestamps).
    expect((await a.get('machines', m.id))?.name).toBe('Barista Express');

    const b = await freshDb();
    await new SyncEngine(b, client().api).run();
    expect((await b.get('bags', bag.id))?.machineId).toBe(m.id);
    for (const id of ids) expect(await b.get('shots', id)).toBeTruthy();
  });

  it('drains a 1,200-record backlog in ≤500 batches, and a new device pages the pull (hasMore)', async () => {
    const a = await freshDb();
    await tree(a, 1200);
    const { api, stats } = client();
    const r = await new SyncEngine(a, api).run();
    expect(r.ok).toBe(true);
    expect(await a.count('outbox')).toBe(0);
    expect(Math.max(...stats.sizes)).toBeLessThanOrEqual(500);
    expect(stats.requests).toBeGreaterThanOrEqual(3);

    const b = await freshDb();
    const c2 = client();
    await new SyncEngine(b, c2.api).run();
    expect(c2.stats.requests).toBeGreaterThanOrEqual(3);
    expect(await b.count('shots')).toBeGreaterThanOrEqual(1200);
  }, 60_000);

  it('version guard: an edit made while the request is in flight stays queued and wins on the next push', async () => {
    const a = await freshDb();
    const { m } = await tree(a, 0);
    let edited = false;
    const { api } = client({
      after: async () => {
        if (edited) return;
        edited = true;
        await updateMachine(a, m.id, { name: 'Renamed during sync' });
      },
    });
    const engine = new SyncEngine(a, api);
    await engine.run();
    // The pulled (older) server copy must not overwrite the queued local edit.
    expect((await a.get('machines', m.id))?.name).toBe('Renamed during sync');
    // The machine was re-queued (version 2) and pushed by the coalesced/looped run or the next one.
    await engine.run();
    expect(await a.count('outbox')).toBe(0);
    const b = await freshDb();
    await new SyncEngine(b, client().api).run();
    expect((await b.get('machines', m.id))?.name).toBe('Renamed during sync');
  });

  it('halves the batch on 413 and still delivers everything', async () => {
    const a = await freshDb();
    await tree(a, 200);
    const { api, stats } = client({
      before: (body) => {
        const n = Object.values(body.changes).reduce((s, x) => s + x.length, 0);
        if (n > 60) return new Response(JSON.stringify({ error: { code: 'payload_too_large', message: 'too many' } }), { status: 413, headers: { 'content-type': 'application/json' } });
      },
    });
    const engine = new SyncEngine(a, api);
    const r = await engine.run();
    expect(r.ok).toBe(true);
    expect(engine.batchSize).toBeLessThanOrEqual(60);
    expect(await a.count('outbox')).toBe(0);
    expect(stats.sizes.some((n) => n > 60)).toBe(true);
  });

  it('non-retryable rejections leave the outbox and are flagged for the user', async () => {
    const a = await freshDb();
    const { bag, m } = await tree(a, 0);
    const bad = await createShot(a, { bagId: bag.id, machineId: m.id, grindSetting: 5, doseG: 99, yieldG: null, timeS: null, feedbackTags: [], rating: null, notes: null, predictedSetting: null, predictedTime: null });
    const r = await new SyncEngine(a, client().api).run();
    expect(r.ok).toBe(true);
    expect(await a.count('outbox')).toBe(0);
    const flagged = await getMeta(a, 'flagged');
    expect(flagged).toEqual([expect.objectContaining({ entity: 'shots', id: bad.id, code: 'validation_error', retryable: false })]);
  });

  it('a child whose parent never reaches the outbox is flagged (step 8), not retried forever', async () => {
    const a = await freshDb();
    const m = await createMachine(a, BE);
    // A bag that exists locally but was never queued (e.g. corrupted / demo data).
    const orphanBag = { id: crypto.randomUUID(), beanId: crypto.randomUUID(), machineId: m.id, openedAt: null, finishedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
    await a.put('bags', orphanBag);
    const s = await createShot(a, { bagId: orphanBag.id, machineId: m.id, grindSetting: 5, doseG: 18, yieldG: null, timeS: null, feedbackTags: [], rating: null, notes: null, predictedSetting: null, predictedTime: null });
    const { api, stats } = client();
    const r = await new SyncEngine(a, api).run();
    expect(r.ok).toBe(true);
    expect(stats.requests).toBeLessThanOrEqual(3);
    expect(await a.count('outbox')).toBe(0);
    expect(await getMeta(a, 'flagged')).toEqual([expect.objectContaining({ id: s.id, code: 'missing_reference' })]);
  });

  it('deletes win: a stale edit on another device is rejected and the server tombstone is applied', async () => {
    const a = await freshDb();
    const b = await freshDb();
    const { ids } = await tree(a, 1);
    const ea = new SyncEngine(a, client().api);
    const eb = new SyncEngine(b, client().api);
    await ea.run();
    await eb.run();
    await deleteRecord(a, 'shots', ids[0]!);
    await ea.run();
    // b edits the same shot offline, then syncs.
    const shot = (await b.get('shots', ids[0]!))!;
    await writeRecord(b, 'shots', { ...shot, notes: 'stale edit' });
    await eb.run();
    expect((await b.get('shots', ids[0]!))?.deletedAt).toBeTruthy();
    expect(await b.count('outbox')).toBe(0);
    // `deleted` is not an error for the person: dropped and tombstone applied, nothing flagged.
    expect(await getMeta(b, 'flagged')).toEqual([]);
  });

  it('a `deleted` rejection is dropped even if B edited again while the push was in flight', async () => {
    const a = await freshDb();
    const b = await freshDb();
    const { ids } = await tree(a, 1);
    const ea = new SyncEngine(a, client().api);
    await ea.run();
    await new SyncEngine(b, client().api).run();
    await deleteRecord(a, 'shots', ids[0]!);
    await ea.run();
    const shot = (await b.get('shots', ids[0]!))!;
    await writeRecord(b, 'shots', { ...shot, notes: 'stale edit' });
    let edited = false;
    const eb = new SyncEngine(b, client({
      after: async () => {
        if (edited) return;
        edited = true;
        await writeRecord(b, 'shots', { ...shot, notes: 'edited again mid-flight' });
      },
    }).api);
    const r = await eb.run();
    expect(r.ok).toBe(true);
    expect((await b.get('shots', ids[0]!))?.deletedAt).toBeTruthy();
    expect(await b.count('outbox')).toBe(0);
    expect(await getMeta(b, 'flagged')).toEqual([]);
  });

  it('network failure keeps everything queued and reports a retryable error', async () => {
    const a = await freshDb();
    await tree(a, 2);
    const { api } = client({
      before: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const r = await new SyncEngine(a, api).run();
    expect(r).toMatchObject({ ok: false, error: { code: 'network_error', retryable: true } });
    expect(await a.count('outbox')).toBe(5);
    expect(await getMeta(a, 'cursor')).toBeNull();
  });

  it('concurrent run() calls never overlap requests', async () => {
    const a = await freshDb();
    await tree(a, 5);
    const { api, stats } = client();
    const engine = new SyncEngine(a, api);
    const results = await Promise.all([engine.run(), engine.run(), engine.run()]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(stats.maxConcurrent).toBe(1);
    expect(await a.count('outbox')).toBe(0);
  });
});
