import { describe, expect, it } from 'vitest';
import { parseLearnedParams } from '@beanz/model';
import { BARISTA_EXPRESS_PRESET } from '@beanz/shared';
import { bagPush, beanPush, machinePush, shotPush } from './fixtures';
import { useTestApp } from './helpers';

// Duplicate preset machine from a device that onboarded offline before its first sync
// (CONTRACTS.md §4 "Duplicate machines").
const preset = { presetId: BARISTA_EXPRESS_PRESET.id };

describe('sync: duplicate preset machine from a never-synced device', () => {
  const t = useTestApp();

  it('merges it into the existing machine and re-points its bags and shots', async () => {
    // Device A: onboarded, synced, logged a shot.
    const a = machinePush(preset);
    const bean = beanPush();
    const bagA = bagPush(bean.id, a.id);
    await t.api.sync({ cursor: null, changes: { machines: [a], beans: [bean], bags: [bagA] } });

    // Device B: offline first launch → onboarded the same preset, logged a bag + 2 shots.
    const b = machinePush(preset);
    const beanB = beanPush({ name: 'Kenya' });
    const bagB = bagPush(beanB.id, b.id);
    const shots = [shotPush(bagB.id, b.id, { timeS: 20 }), shotPush(bagB.id, b.id, { grindSetting: 4, timeS: 27 })];
    const r = await t.api.sync({ cursor: null, changes: { machines: [b], beans: [beanB], bags: [bagB], shots } });

    expect(r.rejected).toEqual([]);
    expect(r.accepted.machines).toEqual([b.id]);
    const tomb = r.changes.machines.find((m) => m.id === b.id)!;
    expect(tomb.deletedAt).not.toBeNull();
    expect(tomb.mergedIntoId).toBe(a.id);
    expect(r.changes.machines.find((m) => m.id === a.id)?.mergedIntoId).toBeNull();
    expect(r.changes.bags.find((x) => x.id === bagB.id)?.machineId).toBe(a.id);
    expect(r.changes.shots.map((s) => s.machineId)).toEqual([a.id, a.id]);

    // Only one live machine; the original learned from B's shots.
    expect((await t.api.machines.list()).map((m) => m.id)).toEqual([a.id]);
    expect(parseLearnedParams((await t.api.machines.get(a.id)).learnedParams)).not.toBeNull();

    // B keeps pushing with the old id (outbox written before it saw the tombstone): still re-pointed.
    const late = shotPush(bagB.id, b.id, { timeS: 30 });
    const r2 = await t.api.sync({ cursor: r.cursor, changes: { machines: [b], shots: [late] } });
    expect(r2.rejected).toEqual([]);
    expect(r2.accepted).toMatchObject({ machines: [b.id], shots: [late.id] });
    expect(r2.changes.shots.find((s) => s.id === late.id)?.machineId).toBe(a.id);
    // The tombstone comes back so the device converges even though its cursor is past it.
    expect(r2.changes.machines.find((m) => m.id === b.id)?.mergedIntoId).toBe(a.id);
  });

  it('does not merge for a device that has synced before (an intentional second machine)', async () => {
    const start = await t.api.sync({ cursor: null });
    const second = machinePush(preset);
    const r = await t.api.sync({ cursor: start.cursor, changes: { machines: [second] } });
    expect(r.changes.machines.find((m) => m.id === second.id)).toMatchObject({ deletedAt: null, mergedIntoId: null });
  });

  it('does not merge when the config differs, or without a presetId', async () => {
    const edited = machinePush({ ...preset, targetTimeMin: 26 });
    const custom = machinePush({ presetId: null });
    const r = await t.api.sync({ cursor: null, changes: { machines: [edited, custom] } });
    for (const id of [edited.id, custom.id])
      expect(r.changes.machines.find((m) => m.id === id)).toMatchObject({ deletedAt: null, mergedIntoId: null });
  });

  it('REST create stores presetId and returns mergedIntoId: null', async () => {
    const m = await t.api.machines.create({ name: 'Mine', scaleMin: 1, scaleMax: 16, presetId: 'sage-barista-express' });
    expect(m).toMatchObject({ presetId: 'sage-barista-express', mergedIntoId: null });
  });
});
