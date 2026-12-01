import { describe, expect, it } from 'vitest';
import {
  BARISTA_EXPRESS_PRESET,
  MACHINE_PRESETS,
  MachineCreate,
  MachineFields,
  MachinePush,
  PageResponse,
  Shot,
  ShotListQuery,
  SyncRejection,
  createApiClient,
  findMachinePreset,
  machineFromPreset,
} from '../src/index';

describe('MACHINE_PRESETS', () => {
  it('includes the Barista Express with the owner-confirmed numbers', () => {
    expect(MACHINE_PRESETS).toContain(BARISTA_EXPRESS_PRESET);
    expect(findMachinePreset('sage-barista-express')).toBe(BARISTA_EXPRESS_PRESET);
    expect(BARISTA_EXPRESS_PRESET.modelCodes).toEqual(['BES870', 'BES875']);
    expect(BARISTA_EXPRESS_PRESET.machine).toMatchObject({
      scaleMin: 1,
      scaleMax: 16,
      step: 1,
      stepped: true,
      secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 },
      defaultDose: 18,
      defaultRatio: 2,
      targetTimeMin: 25,
      targetTimeMax: 30,
    });
  });

  it('every preset is a valid machine (create body, full fields and sync push)', () => {
    const ids = new Set<string>();
    for (const p of MACHINE_PRESETS) {
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      const m = machineFromPreset(p);
      expect(MachineCreate.safeParse(m).success).toBe(true);
      expect(MachineFields.parse(m)).toEqual(m);
      expect(MachinePush.safeParse({ ...m, id: crypto.randomUUID() }).success).toBe(true);
    }
  });

  it('machineFromPreset applies overrides and returns a mutable copy', () => {
    const id = crypto.randomUUID();
    const m = machineFromPreset(BARISTA_EXPRESS_PRESET, { id, name: 'Kitchen', defaultDose: 19 });
    expect(m).toMatchObject({ id, name: 'Kitchen', defaultDose: 19, brand: 'Sage', learnedParams: null });
    m.secondaryAdjustment!.value = 3;
    expect(BARISTA_EXPRESS_PRESET.machine.secondaryAdjustment!.value).toBe(5);
    expect(Object.isFrozen(BARISTA_EXPRESS_PRESET.machine)).toBe(true);
  });
});

describe('list + sync contract additions', () => {
  it('list queries coerce limit and reject unknown params', () => {
    expect(ShotListQuery.parse({ limit: '20' })).toEqual({ limit: 20 });
    expect(ShotListQuery.parse({})).toEqual({ limit: 50 });
    expect(ShotListQuery.safeParse({ limit: '500' }).success).toBe(false);
    expect(ShotListQuery.safeParse({ beanId: crypto.randomUUID() }).success).toBe(false);
  });

  it('PageResponse allows a null nextCursor', () => {
    expect(PageResponse(Shot).parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
  });

  it('SyncRejection.retryable defaults to false (older servers omit it)', () => {
    expect(SyncRejection.parse({ entity: 'shots', id: 'x', code: 'validation_error', message: 'm' }).retryable).toBe(false);
  });

  it('client builds paged list URLs and CRUD paths', async () => {
    const calls: string[] = [];
    const api = createApiClient({
      baseUrl: 'http://x/',
      fetch: async (input, init) => {
        calls.push(`${init?.method} ${String(input)}`);
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
      },
    });
    const bagId = crypto.randomUUID();
    await api.shots.list({ bagId, limit: 10 });
    await api.beans.list();
    await api.bags.list({ machineId: undefined, cursor: 'abc' });
    await api.shots.delete(bagId).catch(() => undefined);
    expect(calls).toEqual([
      `GET http://x/api/shots?bagId=${bagId}&limit=10`,
      'GET http://x/api/beans',
      'GET http://x/api/bags?cursor=abc',
      `DELETE http://x/api/shots/${bagId}`,
    ]);
  });
});
