import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ScanResponse } from '@beanz/shared';
import { createApp } from '../../apps/api/src/app';
import { loadConfig } from '../../apps/api/src/config';
import { createDb, type DbHandle } from '../../apps/api/src/db/client';
import { stubVision, type UpstreamAnswer } from '../support/vision-stub';

/**
 * Phase 3 API checks that need their own server config (the shared :8787 server is mock mode
 * with the default cap). Each test builds the real app from env vars through `loadConfig`, on an
 * in-memory PGlite; `VISION_MODE=claude` uses the real SDK with a scripted upstream (no network).
 */

const JPEG = readFileSync('e2e/fixtures/bag-synthetic.jpg');

async function server(env: Record<string, string>, answers?: UpstreamAnswer[]) {
  const handle: DbHandle = await createDb({});
  await handle.migrate();
  const queue = [...(answers ?? [])];
  const stub = answers ? stubVision(() => queue.shift() ?? 'ok') : null;
  const config = { ...loadConfig({ PGLITE_DATA_DIR: 'memory://', ...env }), nodeEnv: 'test' };
  const app = createApp({ db: handle.db, dbKind: handle.kind, config, ...(stub ? { vision: stub.vision } : {}) });
  const scan = (bytes: Uint8Array<ArrayBuffer> = new Uint8Array(JPEG), type = 'image/jpeg') => {
    const form = new FormData();
    form.append('image', new Blob([bytes], { type }), 'label.jpg');
    return app.request('/api/scan', { method: 'POST', body: form });
  };
  return { app, scan, stub, close: () => handle.close() };
}

const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string; details?: unknown } }).error;

test.describe('SCAN_DAILY_LIMIT (daily cap)', () => {
  test('SCAN_DAILY_LIMIT=2: two real scans pass, the third is 429 scan_limit_reached with { limit, resetsAt }, without calling the model', async () => {
    const s = await server({ VISION_MODE: 'claude', ANTHROPIC_API_KEY: 'sk-ant-e2e-not-a-real-key', SCAN_DAILY_LIMIT: '2' }, ['ok', 'ok', 'ok']);
    try {
      for (let i = 0; i < 2; i++) {
        const res = await s.scan();
        expect(res.status, `scan ${i + 1}`).toBe(200);
        expect(ScanResponse.parse(await res.json()).mode).toBe('claude');
      }
      const res = await s.scan();
      expect(res.status).toBe(429);
      const err = await codeOf(res);
      expect(err.code).toBe('scan_limit_reached');
      const tomorrow = new Date(Date.parse(new Date().toISOString().slice(0, 10)) + 86_400_000).toISOString();
      expect(err.details).toEqual({ limit: 2, resetsAt: tomorrow });
      expect(s.stub!.state.requests).toBe(2);
    } finally {
      await s.close();
    }
  });

  test('free failures do not count: 400/413/415 before the model, bad key (503) and overloaded (502) are refunded', async () => {
    // overloaded is retried once by the SDK (2 upstream requests), then 502.
    const s = await server({ VISION_MODE: 'claude', ANTHROPIC_API_KEY: 'sk-ant-e2e-not-a-real-key', SCAN_DAILY_LIMIT: '2' }, [
      'bad_key',
      'overloaded',
      'overloaded',
      'ok',
      'ok',
    ]);
    try {
      expect((await s.scan(new Uint8Array(0))).status).toBe(400);
      expect((await s.scan(new TextEncoder().encode('not an image'))).status).toBe(415);
      const heic = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), ...new Uint8Array(32)]);
      expect((await s.scan(heic, 'image/heic')).status).toBe(415); // HEIC refused in claude mode
      const big = new Uint8Array(4 * 1024 * 1024);
      big.set(JPEG.subarray(0, 16));
      expect((await s.scan(big)).status).toBe(413); // > 3.75 MiB in claude mode
      expect(s.stub!.state.requests).toBe(0);

      const badKey = await s.scan();
      expect(badKey.status).toBe(503);
      expect((await codeOf(badKey)).code).toBe('scan_not_configured');
      const busy = await s.scan();
      expect(busy.status).toBe(502);
      expect((await codeOf(busy)).code).toBe('upstream_error');

      expect((await s.scan()).status).toBe(200);
      expect((await s.scan()).status).toBe(200);
      expect((await s.scan()).status).toBe(429);
    } finally {
      await s.close();
    }
  });

  test('a billed failure counts: a refusal (502) and not_a_coffee_bag (422) use up the cap', async () => {
    const s = await server({ VISION_MODE: 'claude', ANTHROPIC_API_KEY: 'sk-ant-e2e-not-a-real-key', SCAN_DAILY_LIMIT: '2' }, ['refusal', 'not_a_bag', 'ok']);
    try {
      const refused = await s.scan();
      expect(refused.status).toBe(502);
      expect((await codeOf(refused)).code).toBe('upstream_error');
      const notBag = await s.scan();
      expect(notBag.status).toBe(422);
      expect((await codeOf(notBag)).code).toBe('not_a_coffee_bag');
      expect((await s.scan()).status).toBe(429);
    } finally {
      await s.close();
    }
  });

  test('SCAN_DAILY_LIMIT=0 disables scanning (429 on the first real scan)', async () => {
    const s = await server({ VISION_MODE: 'claude', ANTHROPIC_API_KEY: 'sk-ant-e2e-not-a-real-key', SCAN_DAILY_LIMIT: '0' }, ['ok']);
    try {
      expect((await s.scan()).status).toBe(429);
      expect(s.stub!.state.requests).toBe(0);
    } finally {
      await s.close();
    }
  });

  test('mock vision never reaches a model, so it is not capped (CONTRACTS: only scans that reach the model count)', async () => {
    const s = await server({ VISION_MODE: 'mock', SCAN_DAILY_LIMIT: '2' });
    try {
      for (let i = 0; i < 4; i++) expect((await s.scan()).status, `mock scan ${i + 1}`).toBe(200);
    } finally {
      await s.close();
    }
  });
});

test.describe('VISION_MODE=claude without ANTHROPIC_API_KEY', () => {
  test('health says scanReady:false; /api/scan → 503 scan_not_configured; validation still runs first', async () => {
    const s = await server({ VISION_MODE: 'claude' });
    try {
      const health = (await (await s.app.request('/api/health')).json()) as Record<string, unknown>;
      expect(health).toMatchObject({ status: 'ok', visionMode: 'claude', scanReady: false });
      const res = await s.scan();
      expect(res.status).toBe(503);
      expect((await codeOf(res)).code).toBe('scan_not_configured');
      expect((await s.scan(new TextEncoder().encode('nope'))).status).toBe(415);
    } finally {
      await s.close();
    }
  });

  test('unset VISION_MODE: claude with a key, mock without (health reflects it)', async () => {
    const withKey = await server({ ANTHROPIC_API_KEY: 'sk-ant-e2e-not-a-real-key' });
    const without = await server({});
    try {
      expect(await (await withKey.app.request('/api/health')).json()).toMatchObject({ visionMode: 'claude', scanReady: true });
      expect(await (await without.app.request('/api/health')).json()).toMatchObject({ visionMode: 'mock', scanReady: true });
    } finally {
      await withKey.close();
      await without.close();
    }
  });
});

test.describe('shared :8787 server (mock)', () => {
  test('health advertises scanReady:true in mock mode', async ({ request }) => {
    const health = (await (await request.get('/api/health')).json()) as Record<string, unknown>;
    expect(health).toMatchObject({ visionMode: 'mock', scanReady: true });
  });

  test('mock scan returns evidence and checkThis per the contract', async ({ request }) => {
    const res = await request.post('/api/scan', { multipart: { image: { name: 'bag.jpg', mimeType: 'image/jpeg', buffer: JPEG } } });
    expect(res.status()).toBe(200);
    const body = ScanResponse.parse(await res.json());
    expect(body.checkThis).toEqual(['roastLevel']);
    expect(body.evidence?.roastLevel).toBe('Light roast');
    for (const k of body.checkThis ?? []) expect(body.confidence[k]!).toBeLessThan(0.6);
  });
});
