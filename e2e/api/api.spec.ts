import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { ApiErrorBody, HealthResponse, ListResponse, Machine, MACHINE_DEFAULTS, ScanResponse, SyncResponse } from '@beanz/shared';

/**
 * API contract smoke over real HTTP against the running server (in-memory PGlite,
 * VISION_MODE=mock). Responses are validated with the Zod schemas from @beanz/shared, so a
 * drift between the server and the contract fails here. The DB is shared by all tests in
 * the run, so every test uses fresh UUIDs and never assumes an empty table.
 */

async function expectError(res: APIResponse, status: number, code: string) {
  expect(res.status(), await res.text()).toBe(status);
  expect(res.headers()['content-type']).toContain('application/json');
  const body = ApiErrorBody.parse(await res.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message.length).toBeGreaterThan(0);
  return body;
}

const machineFields = (over: Record<string, unknown> = {}) => ({
  ...MACHINE_DEFAULTS,
  name: `E2E grinder ${randomUUID().slice(0, 8)}`,
  scaleMin: 0,
  scaleMax: 40,
  step: 0.5,
  stepped: false,
  ...over,
});

test.describe('health', () => {
  test('GET /api/health matches the contract', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    const body = HealthResponse.parse(await res.json());
    expect(body).toMatchObject({ status: 'ok', db: 'pglite', visionMode: 'mock' });
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  });

  test('unknown route → 404 not_found in the error shape', async ({ request }) => {
    await expectError(await request.get('/api/nope'), 404, 'not_found');
  });

  test('CORS allows the web dev origin', async ({ request }) => {
    const res = await request.fetch('/api/machines', {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5174', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    expect(res.status()).toBeLessThan(300);
    expect(res.headers()['access-control-allow-origin']).toBe('http://localhost:5174');
  });
});

test.describe('machines CRUD', () => {
  test('create → get → list → patch → delete → 404 round-trip', async ({ request }) => {
    const id = randomUUID();
    const create = {
      id,
      name: 'E2E Barista Express',
      brand: 'Sage',
      scaleMin: 1,
      scaleMax: 16,
      secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 },
    };
    const created = await request.post('/api/machines', { data: create });
    expect(created.status(), await created.text()).toBe(201);
    const m = Machine.parse(await created.json());
    expect(m).toMatchObject({ ...create, model: null, step: 1, stepped: true, defaultDose: 18, defaultRatio: 2, targetTimeMin: 25, targetTimeMax: 30, deletedAt: null, learnedParams: null });
    expect(m.createdAt).toBe(m.updatedAt);

    const got = await request.get(`/api/machines/${id}`);
    expect(got.status()).toBe(200);
    expect(Machine.parse(await got.json())).toEqual(m);

    const list = ListResponse(Machine).parse(await (await request.get('/api/machines')).json());
    expect(list.items.map((x) => x.id)).toContain(id);

    const patched = await request.patch(`/api/machines/${id}`, { data: { name: 'Renamed', defaultDose: 19 } });
    expect(patched.status(), await patched.text()).toBe(200);
    const p = Machine.parse(await patched.json());
    expect(p).toMatchObject({ id, name: 'Renamed', defaultDose: 19, brand: 'Sage', scaleMax: 16 });
    expect(Date.parse(p.updatedAt)).toBeGreaterThanOrEqual(Date.parse(m.updatedAt));

    const del = await request.delete(`/api/machines/${id}`);
    expect(del.status()).toBe(204);
    await expectError(await request.get(`/api/machines/${id}`), 404, 'not_found');
    await expectError(await request.delete(`/api/machines/${id}`), 404, 'not_found');
    await expectError(await request.patch(`/api/machines/${id}`, { data: { name: 'x' } }), 404, 'not_found');
    const after = ListResponse(Machine).parse(await (await request.get('/api/machines')).json());
    expect(after.items.map((x) => x.id)).not.toContain(id);
  });

  test('server generates an id when omitted', async ({ request }) => {
    const res = await request.post('/api/machines', { data: { name: 'No id', scaleMin: 1, scaleMax: 30 } });
    expect(res.status()).toBe(201);
    expect(Machine.parse(await res.json()).id).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('duplicate id → 409 already_exists', async ({ request }) => {
    const id = randomUUID();
    expect((await request.post('/api/machines', { data: { id, name: 'Dup', scaleMin: 1, scaleMax: 16 } })).status()).toBe(201);
    await expectError(await request.post('/api/machines', { data: { id, name: 'Dup again', scaleMin: 1, scaleMax: 16 } }), 409, 'already_exists');
  });
});

test.describe('validation error shape', () => {
  test('missing required fields → 400 validation_error with details[{path,message}]', async ({ request }) => {
    const body = await expectError(await request.post('/api/machines', { data: {} }), 400, 'validation_error');
    expect(Array.isArray(body.error.details)).toBe(true);
    const details = body.error.details as { path: unknown; message: string }[];
    expect(details.length).toBeGreaterThan(0);
    for (const d of details) {
      expect(d).toHaveProperty('path');
      expect(typeof d.message).toBe('string');
    }
  });

  test('cross-field rule: scaleMin must be less than scaleMax', async ({ request }) => {
    const body = await expectError(await request.post('/api/machines', { data: { name: 'Bad', scaleMin: 10, scaleMax: 2 } }), 400, 'validation_error');
    expect(JSON.stringify(body.error)).toContain('scaleMin must be less than scaleMax');
  });

  test('PATCH re-checks rules after merge and rejects unknown keys', async ({ request }) => {
    const id = randomUUID();
    expect((await request.post('/api/machines', { data: { id, name: 'Merge', scaleMin: 1, scaleMax: 16 } })).status()).toBe(201);
    await expectError(await request.patch(`/api/machines/${id}`, { data: { scaleMin: 20 } }), 400, 'validation_error');
    await expectError(await request.patch(`/api/machines/${id}`, { data: { colour: 'red' } }), 400, 'validation_error');
    // The rejected patches changed nothing.
    expect(Machine.parse(await (await request.get(`/api/machines/${id}`)).json()).scaleMin).toBe(1);
  });

  test('malformed JSON → 400 invalid_json', async ({ request }) => {
    await expectError(await request.post('/api/machines', { headers: { 'content-type': 'application/json' }, data: Buffer.from('{"name": ') }), 400, 'invalid_json');
  });

  test('malformed id → 400 validation_error', async ({ request }) => {
    await expectError(await request.get('/api/machines/not-a-uuid'), 400, 'validation_error');
  });

  test('out-of-range values → 400 validation_error', async ({ request }) => {
    await expectError(await request.post('/api/machines', { data: { name: 'Heavy', scaleMin: 1, scaleMax: 16, defaultDose: 99 } }), 400, 'validation_error');
    await expectError(await request.post('/api/machines', { data: { name: '', scaleMin: 1, scaleMax: 16 } }), 400, 'validation_error');
  });
});

test.describe('POST /api/scan (mock vision)', () => {
  const jpeg = readFileSync('e2e/fixtures/bag-synthetic.jpg');

  test('fixture JPEG → 200 mock profile; confidence keys match profile keys', async ({ request }) => {
    const res = await request.post('/api/scan', { multipart: { image: { name: 'bag.jpg', mimeType: 'image/jpeg', buffer: jpeg } } });
    expect(res.status(), await res.text()).toBe(200);
    const body = ScanResponse.parse(await res.json());
    expect(body.mode).toBe('mock');
    expect(body.profile.name).toBeTruthy();
    expect(Object.keys(body.confidence).sort()).toEqual(Object.keys(body.profile).sort());
    for (const v of Object.values(body.confidence)) expect(v).toBeGreaterThanOrEqual(0);
    expect(body.warnings.join(' ')).toMatch(/mock/i);
  });

  test('not multipart → 415', async ({ request }) => {
    await expectError(await request.post('/api/scan', { data: { image: 'x' } }), 415, 'unsupported_media_type');
  });

  test('missing image field → 400', async ({ request }) => {
    await expectError(await request.post('/api/scan', { multipart: { other: 'x' } }), 400, 'validation_error');
  });

  test('empty image → 400', async ({ request }) => {
    await expectError(
      await request.post('/api/scan', { multipart: { image: { name: 'e.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(0) } } }),
      400,
      'validation_error',
    );
  });

  test('text disguised as JPEG → 415 (magic bytes are checked)', async ({ request }) => {
    await expectError(
      await request.post('/api/scan', { multipart: { image: { name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('definitely not an image, just text') } } }),
      415,
      'unsupported_media_type',
    );
  });

  test('JPEG bytes declared as PNG → 415', async ({ request }) => {
    await expectError(
      await request.post('/api/scan', { multipart: { image: { name: 'x.png', mimeType: 'image/png', buffer: jpeg } } }),
      415,
      'unsupported_media_type',
    );
  });
});

test.describe('POST /api/sync', () => {
  function tree() {
    const now = new Date().toISOString();
    const machine = { id: randomUUID(), deletedAt: null, ...machineFields() };
    const bean = {
      id: randomUUID(),
      deletedAt: null,
      name: 'E2E Sync Bean',
      roaster: null,
      origin: 'Kenya',
      region: null,
      altitudeM: 1800,
      variety: null,
      process: 'washed',
      roastLevel: 'light',
      roastDate: '2026-11-20',
      tastingNotes: ['blackcurrant'],
      source: 'manual',
      scanImageRef: null,
      extractionConfidence: null,
    };
    const bag = { id: randomUUID(), deletedAt: null, beanId: bean.id, machineId: machine.id, openedAt: now, finishedAt: null };
    const shot = {
      id: randomUUID(),
      deletedAt: null,
      bagId: bag.id,
      machineId: machine.id,
      grindSetting: 12.5,
      doseG: 18,
      yieldG: 36,
      timeS: 21,
      feedbackTags: ['too_fast', 'sour'],
      rating: 2,
      notes: 'e2e',
      predictedSetting: 13,
      predictedTime: 27,
      pulledAt: now,
    };
    return { machine, bean, bag, shot };
  }

  test('push a whole tree, then pull it back with server timestamps', async ({ request }) => {
    const t = tree();
    const res = await request.post('/api/sync', {
      data: { cursor: null, changes: { machines: [t.machine], beans: [t.bean], bags: [t.bag], shots: [t.shot] } },
    });
    expect(res.status(), await res.text()).toBe(200);
    const body = SyncResponse.parse(await res.json());
    expect(body.rejected).toEqual([]);
    expect(body.accepted).toEqual({ machines: [t.machine.id], beans: [t.bean.id], bags: [t.bag.id], shots: [t.shot.id] });
    expect(body.cursor).toMatch(/^\d+$/);
    // Pull with cursor=null includes our own push (possibly paged; we only need ours).
    const pulledShot = body.changes.shots.find((s) => s.id === t.shot.id);
    if (!body.hasMore) {
      expect(pulledShot).toMatchObject({ grindSetting: 12.5, feedbackTags: ['too_fast', 'sour'], deletedAt: null });
      expect(body.changes.machines.find((m) => m.id === t.machine.id)?.name).toBe(t.machine.name);
    }

    // Records pushed through sync are visible over REST.
    expect((await request.get(`/api/machines/${t.machine.id}`)).status()).toBe(200);

    // Nothing new after the returned cursor (other parallel tests may write, so only check ours).
    const again = SyncResponse.parse(await (await request.post('/api/sync', { data: { cursor: body.cursor, changes: {} } })).json());
    expect(again.changes.shots.map((s) => s.id)).not.toContain(t.shot.id);
  });

  test('cursor pull sees a later REST write; tombstones sync', async ({ request }) => {
    const t = tree();
    const first = SyncResponse.parse(await (await request.post('/api/sync', { data: { cursor: null, changes: { machines: [t.machine] } } })).json());
    const cursor = first.cursor;
    expect((await request.patch(`/api/machines/${t.machine.id}`, { data: { name: 'Changed over REST' } })).status()).toBe(200);
    const pull = SyncResponse.parse(await (await request.post('/api/sync', { data: { cursor, changes: {} } })).json());
    expect(pull.changes.machines.find((m) => m.id === t.machine.id)?.name).toBe('Changed over REST');

    const deletedAt = new Date().toISOString();
    const del = SyncResponse.parse(
      await (await request.post('/api/sync', { data: { cursor: pull.cursor, changes: { machines: [{ ...t.machine, deletedAt }] } } })).json(),
    );
    expect(del.accepted.machines).toEqual([t.machine.id]);
    expect(del.changes.machines.find((m) => m.id === t.machine.id)?.deletedAt).not.toBeNull();
    await expectError(await request.get(`/api/machines/${t.machine.id}`), 404, 'not_found');
  });

  test('idempotent replay and per-record rejection', async ({ request }) => {
    const t = tree();
    const push = { cursor: null, changes: { machines: [t.machine], beans: [t.bean], bags: [t.bag], shots: [t.shot] } };
    const a = SyncResponse.parse(await (await request.post('/api/sync', { data: push })).json());
    const b = SyncResponse.parse(await (await request.post('/api/sync', { data: push })).json());
    expect(b.accepted).toEqual(a.accepted);
    expect(b.rejected).toEqual([]);

    const orphan = { ...tree().shot, bagId: randomUUID() };
    const bad = { ...tree().machine, scaleMin: 50, scaleMax: 1 };
    const good = tree().machine;
    const r = SyncResponse.parse(await (await request.post('/api/sync', { data: { cursor: null, changes: { machines: [bad, good], shots: [orphan] } } })).json());
    expect(r.accepted.machines).toEqual([good.id]);
    expect(r.accepted.shots).toEqual([]);
    expect(r.rejected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity: 'machines', id: bad.id, code: 'validation_error' }),
        expect.objectContaining({ entity: 'shots', id: orphan.id, code: 'missing_reference' }),
      ]),
    );
  });

  test('envelope errors: bad cursor and bad JSON fail the whole request', async ({ request }) => {
    await expectError(await request.post('/api/sync', { data: { cursor: 'abc', changes: {} } }), 400, 'validation_error');
    await expectError(await request.post('/api/sync', { headers: { 'content-type': 'application/json' }, data: Buffer.from('{') }), 400, 'invalid_json');
  });

  test('more than 500 records → 413 payload_too_large', async ({ request }) => {
    const machines = Array.from({ length: 501 }, () => ({ id: randomUUID(), deletedAt: null, ...machineFields() }));
    await expectError(await request.post('/api/sync', { data: { cursor: null, changes: { machines } } }), 413, 'payload_too_large');
  });
});
