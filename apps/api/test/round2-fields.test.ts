import { describe, expect, it } from 'vitest';
import { learnMachine, parseLearnedParams } from '@beanz/model';
import { BARISTA_EXPRESS_PRESET, machineFromPreset, type Machine } from '@beanz/shared';
import { refreshLearnedParams } from '../src/db/learned';
import { DEV_USER_ID } from '../src/middleware/auth';
import { bagPush, beanPush, machinePush, shotPush } from './fixtures';
import { errorOf, json, useTestApp } from './helpers';

describe('round 2 fields: Shot.secondarySetting, Bean.isDecaf, Bag.frozen', () => {
  const t = useTestApp();

  it('REST: defaults when absent, round-trips when given, patchable, validated', async () => {
    const m = await t.api.machines.create(machineFromPreset(BARISTA_EXPRESS_PRESET));
    const bean = await t.api.beans.create({ name: 'Plain' });
    expect(bean.isDecaf).toBe(false);
    const decaf = await t.api.beans.create({ name: 'Swiss Water decaf', isDecaf: true });
    expect(decaf.isDecaf).toBe(true);
    expect((await t.api.beans.update(decaf.id, { name: 'Renamed' })).isDecaf).toBe(true);
    expect((await t.api.beans.update(decaf.id, { isDecaf: false })).isDecaf).toBe(false);

    const bag = await t.api.bags.create({ beanId: bean.id, machineId: m.id });
    expect(bag.frozen).toBe(false);
    const frozen = await t.api.bags.create({ beanId: bean.id, machineId: m.id, frozen: true });
    expect(frozen.frozen).toBe(true);
    expect((await t.api.bags.update(frozen.id, { finishedAt: '2026-11-30T08:00:00.000Z' })).frozen).toBe(true);

    const s = await t.api.shots.create({ bagId: bag.id, machineId: m.id, grindSetting: 5, doseG: 18 });
    expect(s.secondarySetting).toBeNull();
    const s2 = await t.api.shots.create({ bagId: bag.id, machineId: m.id, grindSetting: 5, doseG: 18, secondarySetting: 4 });
    expect(s2.secondarySetting).toBe(4);
    expect((await t.api.shots.update(s2.id, { notes: 'ok' })).secondarySetting).toBe(4);
    expect((await t.api.shots.update(s2.id, { secondarySetting: null })).secondarySetting).toBeNull();

    for (const [path, body] of [
      ['/api/beans', { name: 'x', isDecaf: 'yes' }],
      ['/api/bags', { beanId: bean.id, frozen: 1 }],
      ['/api/shots', { bagId: bag.id, machineId: m.id, grindSetting: 5, doseG: 18, secondarySetting: 'inner' }],
    ] as const) {
      const res = await t.app.request(path, json(body));
      expect(res.status, path).toBe(400);
      expect((await errorOf(res)).code).toBe('validation_error');
    }
  });

  it('sync: new fields round-trip; an older client omitting them keeps the stored values', async () => {
    const m = machinePush();
    const bean = beanPush({ isDecaf: true });
    const bag = bagPush(bean.id, m.id, { frozen: true });
    const shot = shotPush(bag.id, m.id, { secondarySetting: 6 });
    const r = await t.api.sync({ cursor: null, changes: { machines: [m], beans: [bean], bags: [bag], shots: [shot] } });
    expect(r.rejected).toEqual([]);
    expect(r.changes.beans.find((b) => b.id === bean.id)?.isDecaf).toBe(true);
    expect(r.changes.bags.find((b) => b.id === bag.id)?.frozen).toBe(true);
    expect(r.changes.shots.find((s) => s.id === shot.id)?.secondarySetting).toBe(6);

    // Older client: full records without the new keys (an edit to notes / name / finishedAt).
    const { isDecaf: _d, ...oldBean } = { ...bean, name: 'edited' };
    const { frozen: _f, ...oldBag } = { ...bag, finishedAt: '2026-11-30T08:00:00.000Z' };
    const { secondarySetting: _s, ...oldShot } = { ...shot, notes: 'edited' };
    const r2 = await t.api.sync({ cursor: r.cursor, changes: { beans: [oldBean], bags: [oldBag], shots: [oldShot] } });
    expect(r2.rejected).toEqual([]);
    expect(r2.changes.beans.find((b) => b.id === bean.id)).toMatchObject({ name: 'edited', isDecaf: true });
    expect(r2.changes.bags.find((b) => b.id === bag.id)?.frozen).toBe(true);
    expect(r2.changes.shots.find((s) => s.id === shot.id)).toMatchObject({ notes: 'edited', secondarySetting: 6 });

    // Older client creating records: column defaults apply.
    const newBean = beanPush();
    const newBag = bagPush(newBean.id, m.id);
    const newShot = shotPush(newBag.id, m.id);
    delete (newShot as { secondarySetting?: unknown }).secondarySetting;
    const r3 = await t.api.sync({ cursor: r2.cursor, changes: { beans: [newBean], bags: [newBag], shots: [newShot] } });
    expect(r3.changes.beans.find((b) => b.id === newBean.id)?.isDecaf).toBe(false);
    expect(r3.changes.bags.find((b) => b.id === newBag.id)?.frozen).toBe(false);
    expect(r3.changes.shots.find((s) => s.id === newShot.id)?.secondarySetting).toBeNull();
  });
});

describe('machines.learnedParams cache', () => {
  const t = useTestApp();

  const setup = async () => {
    const m = await t.api.machines.create(machineFromPreset(BARISTA_EXPRESS_PRESET));
    const bean = await t.api.beans.create({ name: 'Learned', roastLevel: 'medium' });
    const bag = await t.api.bags.create({ beanId: bean.id, machineId: m.id });
    return { m, bean, bag };
  };
  const shot = (bagId: string, machineId: string, grindSetting: number, timeS: number, minute: number) => ({
    bagId,
    machineId,
    grindSetting,
    doseG: 18,
    yieldG: 36,
    timeS,
    pulledAt: `2026-11-20T08:${String(minute).padStart(2, '0')}:00.000Z`,
  });

  it('REST create/update/delete recompute it as learnMachine over the machine shots', async () => {
    const { m, bag } = await setup();
    expect(m.learnedParams).toBeNull();

    const a = await t.api.shots.create(shot(bag.id, m.id, 5, 20, 1));
    const b = await t.api.shots.create(shot(bag.id, m.id, 4, 26, 2));
    const after2 = await t.api.machines.get(m.id);
    const lp = parseLearnedParams(after2.learnedParams);
    expect(lp).not.toBeNull();
    expect(lp).toMatchObject({ version: 1, bagCount: 1, shotCount: 2 });
    // Same as computing it directly from the shots.
    const expected = learnMachine(after2 as Machine, [
      { shots: [a, b], bean: { roastLevel: 'medium', process: null, altitudeM: null, roastDate: null, isDecaf: false, frozen: false }, secondaryValue: null },
    ]);
    expect(after2.learnedParams).toEqual(JSON.parse(JSON.stringify(expected)));

    // Pulled to other devices: the machine row has a new seq.
    const pulled = await t.api.sync({ cursor: null });
    expect(pulled.changes.machines.find((x) => x.id === m.id)?.learnedParams).toEqual(after2.learnedParams);

    await t.api.shots.update(b.id, { timeS: 30 });
    const afterPatch = await t.api.machines.get(m.id);
    expect(afterPatch.learnedParams).not.toEqual(after2.learnedParams);

    await t.api.shots.delete(b.id);
    await t.api.shots.delete(a.id);
    expect((await t.api.machines.get(m.id)).learnedParams).toBeNull();
  });

  it('moving a shot to another machine refreshes both machines', async () => {
    const { m, bag } = await setup();
    const other = await t.api.machines.create({ ...machineFromPreset(BARISTA_EXPRESS_PRESET), name: 'Other' });
    const s = await t.api.shots.create(shot(bag.id, m.id, 5, 27, 1));
    expect(parseLearnedParams((await t.api.machines.get(m.id)).learnedParams)?.shotCount).toBe(1);
    await t.api.shots.update(s.id, { machineId: other.id });
    expect((await t.api.machines.get(m.id)).learnedParams).toBeNull();
    expect(parseLearnedParams((await t.api.machines.get(other.id)).learnedParams)?.shotCount).toBe(1);
  });

  it('sync pushes of shots recompute it; the next pull carries it', async () => {
    const m = machinePush();
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    const s1 = shotPush(bag.id, m.id, { grindSetting: 5, timeS: 21, pulledAt: '2026-11-20T08:01:00.000Z' });
    const s2 = shotPush(bag.id, m.id, { grindSetting: 4, timeS: 27, pulledAt: '2026-11-20T08:02:00.000Z' });
    const r = await t.api.sync({ cursor: null, changes: { machines: [m], beans: [bean], bags: [bag], shots: [s1, s2] } });
    expect(r.rejected).toEqual([]);
    const next = await t.api.sync({ cursor: r.cursor });
    const pulled = next.changes.machines.find((x) => x.id === m.id);
    expect(parseLearnedParams(pulled?.learnedParams)).toMatchObject({ bagCount: 1, shotCount: 2 });

    // An exact replay writes nothing, so the machine is not re-sent.
    const replay = await t.api.sync({ cursor: next.cursor, changes: { shots: [s1, s2] } });
    expect(replay.changes.machines).toEqual([]);
    expect((await t.api.sync({ cursor: replay.cursor })).changes.machines).toEqual([]);
  });

  it('never fails the request: errors are logged and swallowed', async () => {
    const broken = { transaction: () => Promise.reject(new Error('db down')) } as never;
    await expect(refreshLearnedParams(broken, DEV_USER_ID, [crypto.randomUUID()])).resolves.toBeUndefined();
  });
});
