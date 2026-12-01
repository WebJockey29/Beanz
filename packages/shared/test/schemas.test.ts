import { describe, expect, it } from 'vitest';
import {
  ApiError,
  FEEDBACK_TAGS,
  MachineCreate,
  MachineUpdate,
  PredictionResult,
  ShotCreate,
  SyncRequest,
  createApiClient,
} from '../src/index';

describe('MachineCreate', () => {
  it('accepts a minimal machine and a client id', () => {
    const m = MachineCreate.parse({
      id: crypto.randomUUID(),
      name: 'Barista Express',
      scaleMin: 1,
      scaleMax: 16,
    });
    expect(m.name).toBe('Barista Express');
  });

  it('rejects an inverted scale and inverted target window', () => {
    const r = MachineCreate.safeParse({
      name: 'x',
      scaleMin: 10,
      scaleMax: 1,
      targetTimeMin: 30,
      targetTimeMax: 20,
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message)).toEqual([
      'scaleMin must be less than scaleMax',
      'targetTimeMin must not exceed targetTimeMax',
    ]);
  });

  it('update rejects unknown keys', () => {
    expect(MachineUpdate.safeParse({ nmae: 'typo' }).success).toBe(false);
  });
});

describe('ShotCreate', () => {
  const base = { bagId: crypto.randomUUID(), machineId: crypto.randomUUID(), grindSetting: 5, doseG: 18 };
  it('accepts every feedback tag and a 1–5 rating', () => {
    expect(ShotCreate.parse({ ...base, feedbackTags: [...FEEDBACK_TAGS], rating: 5 }).rating).toBe(5);
  });
  it('rejects unknown tags and out-of-range ratings', () => {
    expect(ShotCreate.safeParse({ ...base, feedbackTags: ['meh'] }).success).toBe(false);
    expect(ShotCreate.safeParse({ ...base, rating: 6 }).success).toBe(false);
    expect(ShotCreate.safeParse({ ...base, rating: 0 }).success).toBe(false);
  });
});

describe('PredictionResult', () => {
  it('requires lo <= hi', () => {
    const ok = { setting: 5, range: [4, 6], confidence: 0.5, expectedTime: 28, reasons: [] };
    expect(PredictionResult.safeParse(ok).success).toBe(true);
    expect(PredictionResult.safeParse({ ...ok, range: [6, 4] }).success).toBe(false);
  });
});

describe('SyncRequest', () => {
  it('defaults missing change lists to empty', () => {
    const r = SyncRequest.parse({ cursor: null });
    expect(r.changes).toEqual({ machines: [], beans: [], bags: [], shots: [] });
  });
});

describe('createApiClient', () => {
  it('turns error bodies into ApiError', async () => {
    const fetch = async () =>
      new Response(JSON.stringify({ error: { code: 'not_found', message: 'Machine not found' } }), { status: 404 });
    const api = createApiClient({ baseUrl: 'http://x/', fetch });
    const err = await api.machines.get('abc').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: 'not_found', message: 'Machine not found' });
  });

  it('reports network failures as status 0', async () => {
    const api = createApiClient({
      baseUrl: '',
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const err = (await api.health().catch((e: unknown) => e)) as ApiError;
    expect(err.isNetworkError).toBe(true);
  });
});
