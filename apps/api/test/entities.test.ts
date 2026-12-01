import { describe, expect, it } from 'vitest';
import { Bag, Bean, PageResponse, Shot } from '@beanz/shared';
import { DEV_USER_ID } from '../src/middleware/auth';
import { bags as bagsTable, beans as beansTable, machines as machinesTable } from '../src/db/schema';
import { errorOf, json, useTestApp } from './helpers';

describe('/api/beans', () => {
  const t = useTestApp();

  it('creates with defaults, accepts a client id, 409 on reuse', async () => {
    const res = await t.app.request('/api/beans', json({ name: 'Ethiopia Guji' }));
    expect(res.status).toBe(201);
    const b = Bean.parse(await res.json());
    expect(b).toMatchObject({ name: 'Ethiopia Guji', source: 'manual', tastingNotes: [], roastLevel: null, deletedAt: null });

    const id = crypto.randomUUID();
    const mine = await t.api.beans.create({ id, name: 'Client id', roastLevel: 'light', tastingNotes: ['peach'] });
    expect(mine).toMatchObject({ id, roastLevel: 'light', tastingNotes: ['peach'] });
    const dup = await t.app.request('/api/beans', json({ id, name: 'again' }));
    expect(dup.status).toBe(409);
    expect((await errorOf(dup)).code).toBe('already_exists');
  });

  it('gets, patches and soft-deletes', async () => {
    const b = await t.api.beans.create({ name: 'Kenya AA', process: 'washed' });
    expect((await t.api.beans.get(b.id)).name).toBe('Kenya AA');
    const u = await t.api.beans.update(b.id, { roastDate: '2026-11-25', altitudeM: 1800 });
    expect(u).toMatchObject({ roastDate: '2026-11-25', altitudeM: 1800, process: 'washed' });
    await t.api.beans.delete(b.id);
    await expect(t.api.beans.get(b.id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(t.api.beans.update(b.id, { name: 'x' })).rejects.toMatchObject({ status: 404 });
    await expect(t.api.beans.delete(b.id)).rejects.toMatchObject({ status: 404 });
    const { items } = await t.api.beans.list({ limit: 200 });
    expect(items.map((x) => x.id)).not.toContain(b.id);
  });

  it('validates input', async () => {
    for (const body of [{}, { name: '' }, { name: 'x', roastLevel: 'burnt' }, { name: 'x', altitudeM: 9000 }, { name: 'x', extra: 1 }]) {
      const res = await t.app.request('/api/beans', json(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await errorOf(res)).code).toBe('validation_error');
    }
    const badPatch = await t.app.request(`/api/beans/${crypto.randomUUID()}`, json({ unknown: 1 }, 'PATCH'));
    expect(badPatch.status).toBe(400);
    expect((await t.app.request('/api/beans/not-a-uuid')).status).toBe(400);
  });

  it('lists newest first with keyset pagination', async () => {
    const created = [];
    for (let i = 0; i < 5; i++) {
      created.push(await t.api.beans.create({ name: `page ${i}` }));
      await new Promise((r) => setTimeout(r, 2)); // distinct createdAt
    }
    const p1 = await t.api.beans.list({ limit: 2 });
    expect(p1.items.map((b) => b.name)).toEqual(['page 4', 'page 3']);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = await t.api.beans.list({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((b) => b.name)).toEqual(['page 2', 'page 1']);
    // Walk to the end: no duplicates, every bean exactly once, last page has no cursor.
    const seen = [...p1.items, ...p2.items].map((b) => b.id);
    let cursor = p2.nextCursor;
    while (cursor) {
      const p = await t.api.beans.list({ limit: 2, cursor });
      seen.push(...p.items.map((b) => b.id));
      cursor = p.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    for (const c of created) expect(seen).toContain(c.id);
  });

  it('rejects bad list params', async () => {
    for (const q of ['limit=0', 'limit=201', 'limit=abc', 'cursor=!!', 'cursor=Zm9v', 'foo=1']) {
      const res = await t.app.request(`/api/beans?${q}`);
      expect(res.status, q).toBe(400);
      expect((await errorOf(res)).code).toBe('validation_error');
    }
  });
});

describe('/api/bags and /api/shots', () => {
  const t = useTestApp();

  async function tree() {
    const machine = await t.api.machines.create({ name: 'Barista Express', scaleMin: 1, scaleMax: 16 });
    const bean = await t.api.beans.create({ name: 'Colombia Huila', roastLevel: 'medium' });
    const bag = await t.api.bags.create({ beanId: bean.id, machineId: machine.id });
    return { machine, bean, bag };
  }

  it('creates a bag (opened now by default) and checks its references', async () => {
    const { machine, bean, bag } = await tree();
    expect(Bag.parse(bag)).toMatchObject({ beanId: bean.id, machineId: machine.id, finishedAt: null });
    expect(Date.now() - Date.parse(bag.openedAt!)).toBeLessThan(60_000);

    const noBean = await t.app.request('/api/bags', json({ beanId: crypto.randomUUID() }));
    expect(noBean.status).toBe(400);
    const err = await errorOf(noBean);
    expect(err.code).toBe('validation_error');
    expect(err.details).toEqual([{ path: 'beanId', message: expect.stringContaining('does not exist') }]);

    const noMachine = await t.app.request('/api/bags', json({ beanId: bean.id, machineId: crypto.randomUUID() }));
    expect(noMachine.status).toBe(400);

    // A deleted parent can't take new children over REST.
    const gone = await t.api.beans.create({ name: 'gone' });
    await t.api.beans.delete(gone.id);
    const onDeleted = await t.app.request('/api/bags', json({ beanId: gone.id }));
    expect(onDeleted.status).toBe(400);
    expect((await errorOf(onDeleted)).message).toContain('deleted');
  });

  it("doesn't let a bag or shot point at another user's records", async () => {
    const otherUser = '00000000-0000-4000-8000-0000000000ff';
    const beanId = crypto.randomUUID();
    const machineId = crypto.randomUUID();
    const bagId = crypto.randomUUID();
    await t.handle.db.insert(beansTable).values({ id: beanId, userId: otherUser, name: 'not yours' });
    await t.handle.db
      .insert(machinesTable)
      .values({ id: machineId, userId: otherUser, name: 'not yours', scaleMin: 1, scaleMax: 16 });
    await t.handle.db.insert(bagsTable).values({ id: bagId, userId: otherUser, beanId, machineId });

    expect((await t.app.request('/api/bags', json({ beanId }))).status).toBe(400);
    const { machine } = await tree();
    expect((await t.app.request('/api/shots', json({ bagId, machineId: machine.id, grindSetting: 5, doseG: 18 }))).status).toBe(400);
    // And other users' records are invisible.
    expect((await t.app.request(`/api/bags/${bagId}`)).status).toBe(404);
    expect((await t.app.request(`/api/beans/${beanId}`)).status).toBe(404);
    expect(DEV_USER_ID).not.toBe(otherUser);
  });

  it('patches a bag, re-checking only changed references; finishes it', async () => {
    const { bag } = await tree();
    const finished = await t.api.bags.update(bag.id, { finishedAt: '2026-12-01T10:00:00.000Z' });
    expect(finished.finishedAt).toBe('2026-12-01T10:00:00.000Z');
    await expect(t.api.bags.update(bag.id, { beanId: crypto.randomUUID() })).rejects.toMatchObject({
      status: 400,
      code: 'validation_error',
    });
    const cleared = await t.api.bags.update(bag.id, { machineId: null });
    expect(cleared.machineId).toBeNull();
  });

  it('creates shots with defaults and validates them', async () => {
    const { machine, bag } = await tree();
    const s = await t.api.shots.create({ bagId: bag.id, machineId: machine.id, grindSetting: 5, doseG: 18 });
    expect(Shot.parse(s)).toMatchObject({ yieldG: null, timeS: null, feedbackTags: [], rating: null });
    expect(Date.now() - Date.parse(s.pulledAt)).toBeLessThan(60_000);

    const full = await t.api.shots.create({
      bagId: bag.id,
      machineId: machine.id,
      grindSetting: 4.5,
      doseG: 18,
      yieldG: 36,
      timeS: 27,
      feedbackTags: ['great'],
      rating: 5,
      notes: 'sweet',
      predictedSetting: 5,
      predictedTime: 28,
      pulledAt: '2026-11-30T07:00:00.000Z',
    });
    expect(full).toMatchObject({ grindSetting: 4.5, feedbackTags: ['great'], pulledAt: '2026-11-30T07:00:00.000Z' });

    for (const body of [
      { bagId: bag.id, machineId: machine.id, grindSetting: 5 }, // no dose
      { bagId: bag.id, machineId: machine.id, grindSetting: 5, doseG: 18, rating: 6 },
      { bagId: bag.id, machineId: machine.id, grindSetting: 5, doseG: 18, feedbackTags: ['meh'] },
      { bagId: bag.id, machineId: machine.id, grindSetting: 5, doseG: 0 },
      { bagId: bag.id, grindSetting: 5, doseG: 18 }, // no machine
    ]) {
      const res = await t.app.request('/api/shots', json(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const noBag = await t.app.request('/api/shots', json({ bagId: crypto.randomUUID(), machineId: machine.id, grindSetting: 5, doseG: 18 }));
    expect((await errorOf(noBag)).details).toEqual([{ path: 'bagId', message: expect.any(String) }]);

    const upd = await t.api.shots.update(full.id, { timeS: 30, feedbackTags: ['too_slow'], rating: null });
    expect(upd).toMatchObject({ timeS: 30, feedbackTags: ['too_slow'], rating: null, yieldG: 36 });
    await t.api.shots.delete(full.id);
    await expect(t.api.shots.get(full.id)).rejects.toMatchObject({ status: 404 });
  });

  it('filters bags by bean/machine and shots by bag/machine, newest first', async () => {
    const a = await tree();
    const b = await tree();
    await new Promise((r) => setTimeout(r, 2)); // distinct createdAt for a stable order
    const bag2 = await t.api.bags.create({ beanId: a.bean.id, machineId: b.machine.id });
    const shot = (bagId: string, machineId: string, minute: number) =>
      t.api.shots.create({ bagId, machineId, grindSetting: 5, doseG: 18, pulledAt: `2026-11-29T08:${String(minute).padStart(2, '0')}:00.000Z` });
    const s1 = await shot(a.bag.id, a.machine.id, 1);
    const s3 = await shot(a.bag.id, a.machine.id, 3);
    const s2 = await shot(a.bag.id, a.machine.id, 2);
    const other = await shot(b.bag.id, b.machine.id, 4);

    const byBag = await t.api.shots.list({ bagId: a.bag.id });
    expect(byBag.items.map((s) => s.id)).toEqual([s3.id, s2.id, s1.id]);
    expect(byBag.nextCursor).toBeNull();
    const paged = await t.api.shots.list({ bagId: a.bag.id, limit: 1 });
    expect(paged.items.map((s) => s.id)).toEqual([s3.id]);
    const next = await t.api.shots.list({ bagId: a.bag.id, limit: 2, cursor: paged.nextCursor! });
    expect(next.items.map((s) => s.id)).toEqual([s2.id, s1.id]);
    expect((await t.api.shots.list({ machineId: b.machine.id })).items.map((s) => s.id)).toEqual([other.id]);

    expect((await t.api.bags.list({ beanId: a.bean.id })).items.map((x) => x.id)).toEqual([bag2.id, a.bag.id]);
    expect((await t.api.bags.list({ machineId: b.machine.id })).items.map((x) => x.id)).toEqual([bag2.id, b.bag.id]);
    expect((await t.api.bags.list({ beanId: a.bean.id, machineId: a.machine.id })).items.map((x) => x.id)).toEqual([a.bag.id]);

    // Deleted shots drop out of lists.
    await t.api.shots.delete(s2.id);
    expect((await t.api.shots.list({ bagId: a.bag.id })).items.map((s) => s.id)).toEqual([s3.id, s1.id]);

    const raw = await t.app.request(`/api/shots?bagId=${a.bag.id}`);
    PageResponse(Shot).parse(await raw.json());
    expect((await t.app.request('/api/shots?bagId=nope')).status).toBe(400);
  });

  it('REST writes show up in sync pulls', async () => {
    const { cursor } = await t.api.sync({ cursor: null });
    const { bag, machine } = await tree();
    const s = await t.api.shots.create({ bagId: bag.id, machineId: machine.id, grindSetting: 6, doseG: 18 });
    const r = await t.api.sync({ cursor });
    expect(r.changes.bags.map((x) => x.id)).toContain(bag.id);
    expect(r.changes.shots.map((x) => x.id)).toEqual([s.id]);
    await t.api.shots.delete(s.id);
    const del = await t.api.sync({ cursor: r.cursor });
    expect(del.changes.shots[0]).toMatchObject({ id: s.id, deletedAt: expect.any(String) });
  });
});
