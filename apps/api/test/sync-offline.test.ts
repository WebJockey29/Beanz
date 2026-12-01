import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  ENTITY_NAMES,
  SYNC_MAX_PUSH,
  type ApiClient,
  type EntityName,
  type SyncRejection,
  type SyncRequest,
} from '@beanz/shared';
import { machines as machinesTable, shots as shotsTable } from '../src/db/schema';
import { bagPush, beanPush, machinePush, shotPush } from './fixtures';
import { useTestApp } from './helpers';

type Rec = { id: string; deletedAt?: string | null } & Record<string, unknown>;

/**
 * A minimal offline client implementing "How a client syncs" from docs/CONTRACTS.md:
 * a local store + an outbox of record ids, drained parents-first in ≤500 batches.
 */
class OfflineClient {
  store: Record<EntityName, Map<string, Rec>> = { machines: new Map(), beans: new Map(), bags: new Map(), shots: new Map() };
  /** Outbox: entity:id → local version (bumped on every local edit). Insertion order = edit order. */
  outbox = new Map<string, { entity: EntityName; id: string; version: number }>();
  cursor: string | null = null;
  flagged: SyncRejection[] = [];
  requests = 0;

  constructor(private api: ApiClient) {}

  write(entity: EntityName, rec: Rec) {
    this.store[entity].set(rec.id, rec);
    const key = `${entity}:${rec.id}`;
    const prev = this.outbox.get(key);
    this.outbox.delete(key); // re-insert at the end
    this.outbox.set(key, { entity, id: rec.id, version: (prev?.version ?? 0) + 1 });
  }

  remove(entity: EntityName, id: string) {
    this.write(entity, { ...this.store[entity].get(id)!, deletedAt: new Date().toISOString() });
  }

  /** Step 2: parents first (machines → beans → bags → shots), then oldest edit first. */
  nextBatch() {
    const order = (e: EntityName) => ENTITY_NAMES.indexOf(e);
    return [...this.outbox.values()].sort((a, b) => order(a.entity) - order(b.entity)).slice(0, SYNC_MAX_PUSH);
  }

  async sync(opts: { dropFirstResponse?: boolean } = {}) {
    let drop = opts.dropFirstResponse ?? false;
    for (let round = 0; round < 50; round++) {
      const batch = this.nextBatch();
      const changes = { machines: [], beans: [], bags: [], shots: [] } as Record<EntityName, Rec[]>;
      for (const e of batch) changes[e.entity].push(this.store[e.entity].get(e.id)!);
      const res = await this.api.sync({ cursor: this.cursor, changes } as SyncRequest);
      this.requests++;
      if (drop) {
        drop = false; // response lost in transit: nothing applied, retry the same thing
        continue;
      }
      // Step 4: settle the outbox (only if the record wasn't edited again meanwhile).
      const sent = new Map(batch.map((e) => [`${e.entity}:${e.id}`, e.version]));
      const settle = (entity: EntityName, id: string) => {
        const key = `${entity}:${id}`;
        if (this.outbox.get(key)?.version === sent.get(key)) this.outbox.delete(key);
      };
      let progress = 0;
      for (const entity of ENTITY_NAMES)
        for (const id of res.accepted[entity]) {
          settle(entity, id);
          progress++;
        }
      for (const r of res.rejected)
        if (!r.retryable) {
          settle(r.entity, r.id);
          this.flagged.push(r);
        }
      // Step 5: apply pulled records unless a newer local edit is still queued.
      for (const entity of ENTITY_NAMES)
        for (const rec of res.changes[entity]) {
          progress++;
          if (!this.outbox.has(`${entity}:${rec.id}`)) this.store[entity].set(rec.id, rec as Rec);
        }
      this.cursor = res.cursor; // step 6: only after everything above is applied
      if (res.hasMore) continue;
      if (this.outbox.size === 0 || progress === 0) return;
    }
    throw new Error('sync did not converge');
  }

  live(entity: EntityName) {
    return [...this.store[entity].values()].filter((r) => !r.deletedAt);
  }
}

describe('sync: offline client scenarios', () => {
  const t = useTestApp();

  it('first sync on a fresh device pulls everything (paged), tombstones included', async () => {
    const a = new OfflineClient(t.api);
    const m = machinePush();
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    a.write('machines', m);
    a.write('beans', bean);
    a.write('bags', bag);
    for (let i = 0; i < 620; i++) a.write('shots', shotPush(bag.id, m.id, { grindSetting: (i % 16) + 1 }));
    await a.sync();
    expect(a.outbox.size).toBe(0);
    a.remove('shots', [...a.store.shots.keys()][0]!);
    await a.sync();

    const b = new OfflineClient(t.api);
    await b.sync();
    expect(b.requests).toBeGreaterThanOrEqual(2); // > 500 changes → hasMore paging
    expect(b.live('machines').map((x) => x.id)).toEqual([m.id]);
    expect(b.live('bags').map((x) => x.id)).toEqual([bag.id]);
    expect(b.live('shots')).toHaveLength(619);
    expect(b.store.shots.size).toBe(620); // the tombstone arrived too
    // Nothing more to pull.
    const again = await t.api.sync({ cursor: b.cursor });
    expect(again.changes.shots).toEqual([]);
    expect(again.cursor).toBe(b.cursor);
  });

  it('drains a large offline queue in ≤500-record batches, parents first', async () => {
    const c = new OfflineClient(t.api);
    const m = machinePush();
    c.write('machines', m);
    // Interleave writes as a user would: new bag, then its shots, then another bag ...
    for (let b = 0; b < 12; b++) {
      const bean = beanPush({ name: `bean ${b}` });
      c.write('beans', bean);
      const bag = bagPush(bean.id, m.id);
      c.write('bags', bag);
      for (let s = 0; s < 100; s++) c.write('shots', shotPush(bag.id, m.id));
    }
    expect(c.outbox.size).toBe(1 + 12 * 102);
    await c.sync();
    expect(c.outbox.size).toBe(0);
    expect(c.flagged).toEqual([]);
    expect(c.requests).toBeGreaterThanOrEqual(3);
    const rows = await t.handle.db.select({ id: shotsTable.id }).from(shotsTable).where(eq(shotsTable.machineId, m.id));
    expect(rows).toHaveLength(1200);
  });

  it('retry after a dropped response is idempotent and does not re-broadcast', async () => {
    const d = new OfflineClient(t.api);
    await d.sync(); // caught up with earlier tests' data
    d.requests = 0;
    const m = machinePush({ name: 'Dropped' });
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    const shot = shotPush(bag.id, m.id, { feedbackTags: ['sour', 'too_fast'], notes: 'retry me' });
    d.write('machines', m);
    d.write('beans', bean);
    d.write('bags', bag);
    d.write('shots', shot);

    const observer = new OfflineClient(t.api);
    await observer.sync();
    await d.sync({ dropFirstResponse: true });
    expect(d.requests).toBe(2);
    expect(d.outbox.size).toBe(0);
    expect(d.store.shots.get(shot.id)).toMatchObject({ notes: 'retry me', feedbackTags: ['sour', 'too_fast'] });

    // Exactly one copy on the server, and the replay did not bump it again.
    const rows = await t.handle.db.select().from(shotsTable).where(eq(shotsTable.id, shot.id));
    expect(rows).toHaveLength(1);
    await observer.sync();
    expect(observer.store.shots.get(shot.id)?.updatedAt).toBe(d.store.shots.get(shot.id)?.updatedAt);
    // A third replay of the same push: accepted, no new changes for the observer.
    const replay = await t.api.sync({ cursor: observer.cursor, changes: { machines: [m], beans: [bean], bags: [bag], shots: [shot] } });
    expect(replay.accepted.shots).toEqual([shot.id]);
    expect(replay.changes).toEqual({ machines: [], beans: [], bags: [], shots: [] });
    expect(replay.cursor).toBe(observer.cursor);
  });

  it('an offline delete wins over a server edit made meanwhile', async () => {
    const phone = new OfflineClient(t.api);
    const bean = beanPush({ name: 'Edited online' });
    phone.write('beans', bean);
    await phone.sync();
    // Phone goes offline and deletes; meanwhile the record is edited on the server.
    phone.remove('beans', bean.id);
    await t.api.beans.update(bean.id, { roastLevel: 'dark' });
    await phone.sync();
    expect(phone.flagged).toEqual([]);
    await expect(t.api.beans.get(bean.id)).rejects.toMatchObject({ status: 404 });
    expect(phone.store.beans.get(bean.id)?.deletedAt).not.toBeNull();
  });

  it('an offline edit of a record deleted on the server is refused and the tombstone is returned', async () => {
    const phone = new OfflineClient(t.api);
    const bean = beanPush({ name: 'Deleted online' });
    phone.write('beans', bean);
    await phone.sync();
    phone.write('beans', { ...phone.store.beans.get(bean.id)!, name: 'stale offline edit' });
    await t.api.beans.delete(bean.id);
    // Catch the cursor up first, so the tombstone is *behind* the cursor when the edit is pushed.
    const observer = new OfflineClient(t.api);
    await observer.sync();
    const raw = await t.api.sync({ cursor: observer.cursor, changes: { beans: [phone.store.beans.get(bean.id) as never] } });
    expect(raw.rejected).toEqual([
      { entity: 'beans', id: bean.id, code: 'deleted', retryable: false, message: expect.stringContaining('deleted') },
    ]);
    expect(raw.changes.beans).toEqual([expect.objectContaining({ id: bean.id, deletedAt: expect.any(String), name: 'Deleted online' })]);
    // Through the client algorithm: converges to deleted, nothing left queued.
    await phone.sync();
    expect(phone.outbox.size).toBe(0);
    expect(phone.store.beans.get(bean.id)?.deletedAt).not.toBeNull();
    expect(phone.flagged.map((r) => r.code)).toEqual(['deleted']);
    // Re-sending the tombstone itself is a harmless no-op.
    const tomb = await t.api.sync({ cursor: null, changes: { beans: [{ ...bean, deletedAt: new Date().toISOString() }] } });
    expect(tomb.accepted.beans).toEqual([bean.id]);
  });

  it('dependent records pushed before their parent are retryable, then accepted', async () => {
    const m = machinePush();
    const bean = beanPush();
    const bag = bagPush(bean.id, m.id);
    const shots = [shotPush(bag.id, m.id), shotPush(bag.id, m.id)];
    const parents = await t.api.sync({ cursor: null, changes: { machines: [m], beans: [bean] } });
    expect(parents.accepted.machines).toEqual([m.id]);

    // Shots arrive in an earlier request than their bag.
    const early = await t.api.sync({ cursor: null, changes: { shots } });
    expect(early.accepted.shots).toEqual([]);
    expect(early.rejected.map((r) => [r.code, r.retryable])).toEqual([
      ['missing_reference', true],
      ['missing_reference', true],
    ]);
    const late = await t.api.sync({ cursor: null, changes: { bags: [bag], shots } }); // retry with the bag
    expect(late.accepted).toMatchObject({ bags: [bag.id], shots: shots.map((s) => s.id) });
    expect(late.rejected).toEqual([]);

    // A whole new tree in one batch, children listed before parents in the JSON.
    const m2 = machinePush();
    const bean2 = beanPush();
    const bag2 = bagPush(bean2.id, m2.id);
    const s2 = shotPush(bag2.id, m2.id);
    const body = JSON.parse(JSON.stringify({ cursor: null, changes: { shots: [s2], bags: [bag2], beans: [bean2], machines: [m2] } }));
    const tree = await t.api.sync(body);
    expect(tree.rejected).toEqual([]);
    expect(tree.accepted.shots).toEqual([s2.id]);

    // A tombstone for a record the server never saw (parent never synced either): accepted no-op.
    const ghost = await t.api.sync({ cursor: null, changes: { shots: [shotPush(crypto.randomUUID(), m2.id, { deletedAt: new Date().toISOString() })] } });
    expect(ghost.rejected).toEqual([]);
    expect(ghost.accepted.shots).toHaveLength(1);

    // Children of a soft-deleted parent still sync (the delete may have happened offline first).
    await t.api.bags.delete(bag2.id);
    const orphan = await t.api.sync({ cursor: null, changes: { shots: [shotPush(bag2.id, m2.id)] } });
    expect(orphan.rejected).toEqual([]);
  });

  it("refuses ids owned by another account without touching them", async () => {
    const otherUser = '00000000-0000-4000-8000-0000000000ff';
    const id = crypto.randomUUID();
    await t.handle.db.insert(machinesTable).values({ id, userId: otherUser, name: 'theirs', scaleMin: 1, scaleMax: 16 });
    const r = await t.api.sync({ cursor: null, changes: { machines: [machinePush({ id, name: 'mine now?' })] } });
    expect(r.rejected).toEqual([expect.objectContaining({ id, code: 'forbidden', retryable: false })]);
    const [row] = await t.handle.db.select().from(machinesTable).where(eq(machinesTable.id, id));
    expect(row).toMatchObject({ name: 'theirs', userId: otherUser });
  });

  it('a record repeated in one batch: the later copy wins', async () => {
    const m = machinePush({ name: 'first' });
    const r = await t.api.sync({ cursor: null, changes: { machines: [m, { ...m, name: 'second' }] } });
    expect(r.rejected).toEqual([]);
    expect((await t.api.machines.get(m.id)).name).toBe('second');
  });
});
