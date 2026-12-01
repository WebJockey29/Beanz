import { describe, expect, it } from 'vitest';
import type { MachinePush } from '@beanz/shared';
import { errorOf, useTestApp } from './helpers';

const machine = (over: Partial<MachinePush> = {}): MachinePush => ({
  id: crypto.randomUUID(),
  name: 'Barista Express',
  brand: 'Sage',
  model: null,
  scaleMin: 1,
  scaleMax: 16,
  step: 1,
  stepped: true,
  scaleLabels: null,
  secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 },
  defaultDose: 18,
  defaultRatio: 2,
  targetTimeMin: 25,
  targetTimeMax: 30,
  learnedParams: null,
  deletedAt: null,
  ...over,
});

describe('POST /api/sync', () => {
  const t = useTestApp();

  it('full pull on an empty account returns nothing and a cursor', async () => {
    const r = await t.api.sync({ cursor: null });
    expect(r.changes.machines).toEqual([]);
    expect(r.hasMore).toBe(false);
    expect(r.cursor).toBe('0');
  });

  it('pushes offline-created machines and pulls them back with server timestamps', async () => {
    const start = await t.api.sync({ cursor: null });
    const a = machine({ name: 'A' });
    const b = machine({ name: 'B' });
    const r = await t.api.sync({ cursor: start.cursor, changes: { machines: [a, b] } });
    expect(r.accepted.machines).toEqual([a.id, b.id]);
    expect(r.rejected).toEqual([]);
    expect(r.changes.machines.map((m) => m.name)).toEqual(['A', 'B']);
    // Visible through REST too.
    expect((await t.api.machines.get(a.id)).secondaryAdjustment?.name).toBe('Inner burr');

    // Nothing new since the returned cursor.
    const again = await t.api.sync({ cursor: r.cursor });
    expect(again.changes.machines).toEqual([]);
    expect(again.cursor).toBe(r.cursor);
  });

  it('is idempotent: replaying the same push leaves one record with the same content', async () => {
    const m = machine({ name: 'Replay' });
    await t.api.sync({ cursor: null, changes: { machines: [m] } });
    const r = await t.api.sync({ cursor: null, changes: { machines: [m] } });
    expect(r.changes.machines.filter((x) => x.id === m.id)).toHaveLength(1);
    expect((await t.api.machines.list()).filter((x) => x.id === m.id)).toHaveLength(1);
  });

  it('last write received by the server wins, regardless of client updatedAt', async () => {
    const m = machine({ name: 'v1' });
    await t.api.sync({ cursor: null, changes: { machines: [m] } });
    const before = await t.api.sync({ cursor: null });
    await t.api.sync({
      cursor: null,
      changes: { machines: [{ ...m, name: 'v2', updatedAt: '2000-01-01T00:00:00.000Z' }] },
    });
    expect((await t.api.machines.get(m.id)).name).toBe('v2');
    const delta = await t.api.sync({ cursor: before.cursor });
    expect(delta.changes.machines.map((x) => x.name)).toEqual(['v2']);
  });

  it('propagates REST edits and deletes as changes / tombstones', async () => {
    const m = await t.api.machines.create({ name: 'REST', scaleMin: 1, scaleMax: 16 });
    const { cursor } = await t.api.sync({ cursor: null });
    await t.api.machines.update(m.id, { name: 'REST 2' });
    const upd = await t.api.sync({ cursor });
    expect(upd.changes.machines.map((x) => [x.id, x.name])).toEqual([[m.id, 'REST 2']]);
    await t.api.machines.delete(m.id);
    const del = await t.api.sync({ cursor: upd.cursor });
    expect(del.changes.machines[0]).toMatchObject({ id: m.id });
    expect(del.changes.machines[0]!.deletedAt).not.toBeNull();
  });

  it('pushing a tombstone soft-deletes', async () => {
    const m = machine();
    await t.api.sync({ cursor: null, changes: { machines: [m] } });
    await t.api.sync({ cursor: null, changes: { machines: [{ ...m, deletedAt: new Date().toISOString() }] } });
    await expect(t.api.machines.get(m.id)).rejects.toMatchObject({ status: 404 });
  });

  it('rejects invalid records individually, keeping the valid ones', async () => {
    const good = machine({ name: 'good' });
    const bad = machine({ scaleMin: 20, scaleMax: 1 });
    const r = await t.api.sync({
      cursor: null,
      changes: { machines: [good, bad, { id: 'nope' } as never] },
    });
    expect(r.accepted.machines).toEqual([good.id]);
    expect(r.rejected.map((x) => [x.id, x.code])).toEqual([
      [bad.id, 'validation_error'],
      ['nope', 'validation_error'],
    ]);
  });

  it('syncs a bean → bag → shot tree in one push and rejects dangling references', async () => {
    const m = machine();
    const beanId = crypto.randomUUID();
    const bagId = crypto.randomUUID();
    const now = new Date().toISOString();
    const r = await t.api.sync({
      cursor: null,
      changes: {
        machines: [m],
        beans: [
          {
            id: beanId,
            roaster: null,
            name: 'Brazil Cerrado',
            origin: 'Brazil',
            region: null,
            altitudeM: null,
            variety: null,
            process: 'natural',
            roastLevel: 'medium',
            roastDate: null,
            tastingNotes: [],
            source: 'manual',
            scanImageRef: null,
            extractionConfidence: null,
          },
        ],
        bags: [{ id: bagId, beanId, machineId: m.id, openedAt: now, finishedAt: null }],
        shots: [
          {
            id: crypto.randomUUID(),
            bagId,
            machineId: m.id,
            grindSetting: 5,
            doseG: 18,
            yieldG: 36,
            timeS: 28,
            feedbackTags: ['great'],
            rating: 5,
            notes: null,
            predictedSetting: 5,
            predictedTime: 27.5,
            pulledAt: now,
          },
          {
            id: crypto.randomUUID(),
            bagId: crypto.randomUUID(),
            machineId: m.id,
            grindSetting: 5,
            doseG: 18,
            yieldG: 36,
            timeS: 28,
            feedbackTags: [],
            rating: null,
            notes: null,
            predictedSetting: null,
            predictedTime: null,
            pulledAt: now,
          },
        ],
      },
    });
    expect(r.accepted.beans).toEqual([beanId]);
    expect(r.accepted.bags).toEqual([bagId]);
    expect(r.accepted.shots).toHaveLength(1);
    expect(r.rejected.map((x) => x.code)).toEqual(['missing_reference']);
    expect(r.changes.shots[0]).toMatchObject({ feedbackTags: ['great'], rating: 5, pulledAt: now });
  });

  it('pages large pulls with hasMore', async () => {
    const { cursor } = await t.api.sync({ cursor: null });
    const batch = Array.from({ length: 500 }, (_, i) => machine({ name: `bulk ${i}` }));
    await t.api.sync({ cursor: null, changes: { machines: batch } });
    await t.api.sync({ cursor: null, changes: { machines: [machine({ name: 'one more' })] } });
    const p1 = await t.api.sync({ cursor });
    expect(p1.changes.machines).toHaveLength(500);
    expect(p1.hasMore).toBe(true);
    const p2 = await t.api.sync({ cursor: p1.cursor });
    expect(p2.changes.machines.map((x) => x.name)).toEqual(['one more']);
    expect(p2.hasMore).toBe(false);
  });

  it('validates the envelope', async () => {
    await expect(t.api.sync({ cursor: 'abc' })).rejects.toMatchObject({ status: 400, code: 'validation_error' });
    const tooMany = Array.from({ length: 501 }, () => machine());
    await expect(t.api.sync({ cursor: null, changes: { machines: tooMany } })).rejects.toMatchObject({
      status: 413,
    });
  });
});
