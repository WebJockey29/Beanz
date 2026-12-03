// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient, MACHINE_PRESETS, machineFromPreset, type ApiClient } from '@beanz/shared';
import { getMeta, openBeanzDb, setMeta } from '../src/data/db';
import { createBean, createMachine, createShot, openBag, updateBag } from '../src/data/repo';
import { SyncEngine, SyncScheduler } from '../src/data/sync-engine';

/**
 * Against the REAL API (Hono + in-memory PGlite via app.request):
 * - duplicate preset machine merge (CONTRACTS §4 "Duplicate machines", client part)
 * - token mode 401 handling (CONTRACTS §5, client part)
 */
type Fetch = typeof fetch;
const TOKEN = 'test-access-token-0123456789abcdef0123456789';
let devFetch: Fetch;
let tokenFetch: Fetch;
const closers: (() => Promise<void>)[] = [];

beforeAll(async () => {
  const api = (p: string) => new URL(`../../api/src/${p}`, import.meta.url).pathname;
  const { createApp } = await import(/* @vite-ignore */ api('app.ts'));
  const { testConfig } = await import(/* @vite-ignore */ api('config.ts'));
  const { createDb } = await import(/* @vite-ignore */ api('db/client.ts'));
  const make = async (overrides: Record<string, unknown>) => {
    const handle = await createDb({});
    await handle.migrate();
    closers.push(() => handle.close());
    const app = createApp({ db: handle.db, dbKind: handle.kind, config: testConfig(overrides) });
    return ((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(app.request(String(input), init))) as Fetch;
  };
  devFetch = await make({});
  tokenFetch = await make({ authMode: 'token', appAccessToken: TOKEN });
}, 60_000);

afterAll(async () => {
  for (const c of closers) await c();
});

let n = 0;
const freshDb = () => openBeanzDb(`beanz-merge-${++n}`);
const client = (f: Fetch, opts: { token?: () => string | null; before?: () => Promise<void> } = {}): ApiClient =>
  createApiClient({
    baseUrl: 'http://test',
    headers: () => {
      const t = opts.token?.();
      return t ? { authorization: `Bearer ${t}` } : ({} as Record<string, string>);
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      await opts.before?.();
      return f(input, init);
    }) as Fetch,
  });

const BE = MACHINE_PRESETS.find((p) => p.id === 'sage-barista-express') ?? MACHINE_PRESETS[0]!;

describe('duplicate preset machine merge (client side)', () => {
  it('re-points active machine, current bag and queued bags/shots to the surviving machine', async () => {
    // Device A owns the Barista Express.
    const a = await freshDb();
    const original = await createMachine(a, machineFromPreset(BE));
    expect(original.presetId).toBe(BE.id);
    expect((await new SyncEngine(a, client(devFetch)).run()).ok).toBe(true);

    // Device B onboarded offline: same preset, its own id, a bean, bag and shot on it.
    const b = await freshDb();
    const dup = await createMachine(b, machineFromPreset(BE));
    await setMeta(b, 'activeMachineId', dup.id);
    const bean = await createBean(b, { name: 'Offline bean', roastLevel: 'medium' });
    const bag = await openBag(b, bean.id, dup.id);
    await setMeta(b, 'currentBags', { [dup.id]: bag.id });
    await createShot(b, { bagId: bag.id, machineId: dup.id, grindSetting: 9, doseG: 18, yieldG: 36, timeS: 28, feedbackTags: [], rating: null, notes: null, predictedSetting: null, predictedTime: null });

    // The bag is edited while the first sync is in flight, so it stays queued (outbox wins).
    let edited = false;
    const api = client(devFetch, {
      before: async () => {
        if (edited) return;
        edited = true;
        await updateBag(b, bag.id, { finishedAt: null, frozen: true } as never);
      },
    });
    const r = await new SyncEngine(b, api).run();
    expect(r.ok).toBe(true);

    expect(await getMeta(b, 'activeMachineId')).toBe(original.id);
    expect(await getMeta(b, 'currentBags')).toEqual({ [original.id]: bag.id });
    const tomb = await b.get('machines', dup.id);
    expect(tomb?.deletedAt).toBeTruthy();
    expect(tomb?.mergedIntoId).toBe(original.id);
    expect((await b.getAll('machines')).filter((m) => !m.deletedAt).map((m) => m.id)).toEqual([original.id]);
    expect((await b.get('bags', bag.id))?.machineId).toBe(original.id);
    for (const s of await b.getAll('shots')) expect(s.machineId).toBe(original.id);
    expect(await b.get('outbox', `machines:${dup.id}`)).toBeUndefined();

    // Device A sees the shot on its own machine after a pull.
    await new SyncEngine(b, api).run();
    await new SyncEngine(a, client(devFetch)).run();
    const shotsOnA = (await a.getAll('shots')).filter((s) => !s.deletedAt);
    expect(shotsOnA).toHaveLength(1);
    expect(shotsOnA[0]!.machineId).toBe(original.id);
  });

  it('keeps an existing current bag on the surviving machine', async () => {
    const a = await freshDb();
    // A distinct dose so the server merges into THIS machine, not the previous test's.
    const original = await createMachine(a, machineFromPreset(BE, { defaultDose: 19 }));
    await new SyncEngine(a, client(devFetch)).run();
    const b = await freshDb();
    const dup = await createMachine(b, machineFromPreset(BE, { defaultDose: 19 }));
    await setMeta(b, 'activeMachineId', dup.id);
    await setMeta(b, 'currentBags', { [dup.id]: 'bag-dup', [original.id]: 'bag-orig' });
    await new SyncEngine(b, client(devFetch)).run();
    expect(await getMeta(b, 'activeMachineId')).toBe(original.id);
    expect(await getMeta(b, 'currentBags')).toEqual({ [original.id]: 'bag-orig' });
  });
});

describe('access token (CONTRACTS §5)', () => {
  it('a 401 pauses syncing without backoff and keeps the outbox; a saved code resumes it', async () => {
    const db = await freshDb();
    await createMachine(db, machineFromPreset(BE));
    let token: string | null = null;
    let requests = 0;
    const api = client(tokenFetch, {
      token: () => token,
      before: async () => {
        requests++;
      },
    });
    const sched = new SyncScheduler(new SyncEngine(db, api), { enabled: () => true, periodMs: 10_000_000 });
    // start() without DOM listeners: call now() directly.
    (sched as unknown as { stopped: boolean }).stopped = false;
    const first = await sched.now();
    expect(first?.ok).toBe(false);
    expect(sched.state.authRequired).toBe(true);
    expect(sched.state.lastError?.status).toBe(401);
    expect(await db.count('outbox')).toBe(1);
    // Paused: no more requests until resumed.
    expect(await sched.now()).toBeNull();
    expect(requests).toBe(1);

    token = TOKEN;
    const resumed = await sched.resume();
    expect(resumed?.ok).toBe(true);
    expect(sched.state.authRequired).toBe(false);
    expect(await db.count('outbox')).toBe(0);
    (sched as unknown as { stopped: boolean }).stopped = true;
  });

  it('a wrong token is also a 401 (not retried)', async () => {
    const db = await freshDb();
    const sched = new SyncScheduler(new SyncEngine(db, client(tokenFetch, { token: () => 'wrong-wrong-wrong-wrong-wrong-wrong-00' })), { enabled: () => true });
    (sched as unknown as { stopped: boolean }).stopped = false;
    const r = await sched.now();
    expect(r?.ok).toBe(false);
    expect(sched.state.authRequired).toBe(true);
    (sched as unknown as { stopped: boolean }).stopped = true;
  });
});
