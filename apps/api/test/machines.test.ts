import { describe, expect, it } from 'vitest';
import { ApiError, Machine } from '@beanz/shared';
import { errorOf, json, useTestApp } from './helpers';

const express = { name: 'Barista Express', brand: 'Sage', model: 'BES875', scaleMin: 1, scaleMax: 16 };

describe('/api/machines', () => {
  const t = useTestApp();

  it('creates with defaults and a server id', async () => {
    const res = await t.app.request('/api/machines', json(express));
    expect(res.status).toBe(201);
    const m = Machine.parse(await res.json());
    expect(m).toMatchObject({
      ...express,
      step: 1,
      stepped: true,
      defaultDose: 18,
      defaultRatio: 2,
      targetTimeMin: 25,
      targetTimeMax: 30,
      deletedAt: null,
      learnedParams: null,
    });
  });

  it('accepts a client-generated id and rejects reusing it (409)', async () => {
    const id = crypto.randomUUID();
    const m = await t.api.machines.create({ ...express, id, name: 'Client id' });
    expect(m.id).toBe(id);
    const res = await t.app.request('/api/machines', json({ ...express, id }));
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('already_exists');
  });

  it('lists, gets, updates and soft-deletes', async () => {
    const m = await t.api.machines.create({
      name: 'Niche Zero',
      scaleMin: 0,
      scaleMax: 50,
      step: 0.5,
      stepped: false,
      secondaryAdjustment: null,
    });
    expect((await t.api.machines.list()).map((x) => x.id)).toContain(m.id);
    expect((await t.api.machines.get(m.id)).name).toBe('Niche Zero');

    const updated = await t.api.machines.update(m.id, { targetTimeMin: 27, learnedParams: { k: 2.4 } });
    expect(updated).toMatchObject({ targetTimeMin: 27, targetTimeMax: 30, learnedParams: { k: 2.4 } });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(m.updatedAt));

    await t.api.machines.delete(m.id);
    expect((await t.api.machines.list()).map((x) => x.id)).not.toContain(m.id);
    await expect(t.api.machines.get(m.id)).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(t.api.machines.delete(m.id)).rejects.toMatchObject({ status: 404 });
  });

  it('validates input at the boundary', async () => {
    const bad = await t.app.request('/api/machines', json({ name: '', scaleMin: 5, scaleMax: 1 }));
    expect(bad.status).toBe(400);
    const body = await errorOf(bad);
    expect(body.code).toBe('validation_error');
    expect(body.message).toContain('scaleMin must be less than scaleMax');

    const notJson = await t.app.request('/api/machines', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{nope',
    });
    expect(notJson.status).toBe(400);
    expect((await errorOf(notJson)).code).toBe('invalid_json');
  });

  it('checks cross-field rules after merging a PATCH', async () => {
    const m = await t.api.machines.create(express);
    const err = await t.api.machines.update(m.id, { scaleMax: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: 'validation_error' });
    await expect(t.api.machines.update(m.id, { nmae: 'x' } as never)).rejects.toMatchObject({ status: 400 });
  });

  it('rejects malformed and unknown ids', async () => {
    expect((await t.app.request('/api/machines/not-a-uuid')).status).toBe(400);
    const res = await t.app.request(`/api/machines/${crypto.randomUUID()}`, json({ name: 'x' }, 'PATCH'));
    expect(res.status).toBe(404);
  });
});
