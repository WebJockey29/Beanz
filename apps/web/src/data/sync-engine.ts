import { ApiError, ENTITY_NAMES, SYNC_MAX_PUSH, type ApiClient, type EntityName, type SyncRequest } from '@beanz/shared';
import type { IDBPTransaction } from 'idb';
import { ENTITY_STORES, getMeta, outboxKey, type AnyRecord, type BeanzDB, type Db, type FlaggedRejection, type OutboxEntry } from './db';

/**
 * The client half of the offline sync protocol: docs/CONTRACTS.md §4 "How a client syncs",
 * step by step (mirrors the reference OfflineClient in apps/api/test/sync-offline.test.ts).
 *
 * One run: build a ≤500 batch from the outbox (parents first) → POST /api/sync → in ONE
 * IndexedDB transaction settle the outbox (version-guarded), apply pulled records unless the
 * outbox still holds the id, save the cursor → loop on hasMore / progress. Runs never overlap
 * (Web Locks across tabs, a promise chain within one).
 */

export type SyncErrorInfo = { status: number; code: string; message: string; retryable: boolean };
export type SyncRunResult = { ok: true; rounds: number; accepted: number; pulled: number } | { ok: false; error: SyncErrorInfo; rounds: number };

export type SyncEngineOptions = {
  /** Called after each committed round that changed local data (reload the UI snapshot). */
  onApplied?: () => void;
  /** Lock name for navigator.locks (one sync per origin). */
  lockName?: string;
  /** Upper bound on records per push (default SYNC_MAX_PUSH = 500). */
  maxBatch?: number;
  /** Safety valve on rounds per run. */
  maxRounds?: number;
};

const ORDER = (e: EntityName) => ENTITY_NAMES.indexOf(e);

/** Step 2 order: machines → beans → bags → shots, then oldest queued first. */
export function sortOutbox(entries: OutboxEntry[]): OutboxEntry[] {
  return [...entries].sort((a, b) => ORDER(a.entity) - ORDER(b.entity) || a.queuedAt - b.queuedAt || a.id.localeCompare(b.id));
}

/** Parent keys a record depends on (for step 8: is a stuck child's parent still queued?). */
function parentKeys(entity: EntityName, rec: AnyRecord | undefined): string[] {
  if (!rec) return [];
  if (entity === 'bags') {
    const b = rec as { beanId: string; machineId: string | null };
    return [outboxKey('beans', b.beanId), ...(b.machineId ? [outboxKey('machines', b.machineId)] : [])];
  }
  if (entity === 'shots') {
    const s = rec as { bagId: string; machineId: string };
    return [outboxKey('bags', s.bagId), outboxKey('machines', s.machineId)];
  }
  return [];
}

function toErrorInfo(e: unknown): SyncErrorInfo {
  if (e instanceof ApiError) {
    const retryable = e.status === 0 || e.status >= 500 || e.status === 408 || e.status === 429;
    return { status: e.status, code: e.code, message: e.message, retryable };
  }
  return { status: 0, code: 'network_error', message: e instanceof Error ? e.message : String(e), retryable: true };
}

type SyncTx = IDBPTransaction<BeanzDB, ('machines' | 'beans' | 'bags' | 'shots' | 'outbox' | 'meta')[], 'readwrite'>;

/**
 * Move everything local that points at machine `from` to machine `to`: the active machine, the
 * current-bag entry (unless `to` already has one) and the machineId of local bags and shots.
 * Records still queued keep their outbox entry, so they push with the new id (the server would
 * re-point them anyway; this keeps the UI consistent until the next pull).
 */
export async function repointMachine(tx: SyncTx, from: string, to: string): Promise<void> {
  const meta = tx.objectStore('meta');
  if ((await meta.get('activeMachineId')) === from) await meta.put(to, 'activeMachineId');
  const current = ((await meta.get('currentBags')) as Record<string, string> | undefined) ?? {};
  if (from in current) {
    const next = { ...current };
    if (!(to in next)) next[to] = next[from]!;
    delete next[from];
    await meta.put(next, 'currentBags');
  }
  for (const store of ['bags', 'shots'] as const) {
    const os = tx.objectStore(store);
    for (const rec of await os.getAll()) if (rec.machineId === from) await os.put({ ...rec, machineId: to } as never);
  }
}

export class SyncEngine {
  /** Halved on 413 (step 3); stays halved for this engine's lifetime. */
  batchSize: number;
  private chain: Promise<unknown> = Promise.resolve();
  private inFlight: Promise<SyncRunResult> | null = null;
  private again = false;

  constructor(
    private db: Db,
    private api: ApiClient,
    private opts: SyncEngineOptions = {},
  ) {
    this.batchSize = Math.min(opts.maxBatch ?? SYNC_MAX_PUSH, SYNC_MAX_PUSH);
  }

  /**
   * Run a sync. Calls made while one is running coalesce: the running one loops once more and
   * every caller gets its result.
   */
  run(): Promise<SyncRunResult> {
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    const p = (async () => {
      let result: SyncRunResult;
      do {
        this.again = false;
        result = await this.locked(() => this.runOnce());
      } while (this.again && result.ok);
      return result;
    })().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = p;
    return p;
  }

  get running() {
    return this.inFlight !== null;
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
    const name = this.opts.lockName ?? 'beanz-sync';
    const exec = locks?.request ? () => locks.request(name, fn) as Promise<T> : fn;
    const next = this.chain.then(exec, exec);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async runOnce(): Promise<SyncRunResult> {
    const { db } = this;
    const maxRounds = this.opts.maxRounds ?? 1000;
    /** Outbox keys rejected as missing_reference (retryable) in this run. */
    const stuck = new Set<string>();
    let accepted = 0;
    let pulled = 0;
    let rounds = 0;

    while (rounds < maxRounds) {
      // Steps 1–2: cursor + a parents-first batch of whole current records.
      const cursor = await getMeta(db, 'cursor');
      const batch = sortOutbox(await db.getAll('outbox')).slice(0, this.batchSize);
      const sent = new Map<string, number>();
      const changes: Record<EntityName, AnyRecord[]> = { machines: [], beans: [], bags: [], shots: [] };
      for (const e of batch) {
        const rec = await db.get(e.entity, e.id);
        if (!rec) {
          await db.delete('outbox', e.key); // entry without a record: nothing to send, ever
          continue;
        }
        sent.set(e.key, e.version);
        changes[e.entity].push({ ...rec, deletedAt: rec.deletedAt ?? null });
      }

      // Step 3.
      let res;
      try {
        rounds++;
        res = await this.api.sync({ cursor, changes } as SyncRequest);
      } catch (e) {
        if (e instanceof ApiError && e.status === 413 && batch.length > 1) {
          this.batchSize = Math.max(1, Math.floor(batch.length / 2));
          continue;
        }
        return { ok: false, error: toErrorInfo(e), rounds };
      }

      // Steps 4–6 in one transaction.
      const tx = db.transaction([...ENTITY_STORES, 'outbox', 'meta'], 'readwrite');
      const outbox = tx.objectStore('outbox');
      const meta = tx.objectStore('meta');
      const settle = async (key: string) => {
        const entry = await outbox.get(key);
        if (entry && entry.version === sent.get(key)) await outbox.delete(key);
      };
      let roundAccepted = 0;
      for (const entity of ENTITY_NAMES)
        for (const id of res.accepted[entity]) {
          const key = outboxKey(entity, id);
          await settle(key);
          stuck.delete(key);
          roundAccepted++;
        }
      const flaggedNow: FlaggedRejection[] = [];
      for (const r of res.rejected) {
        const key = outboxKey(r.entity as EntityName, r.id);
        if (r.retryable) stuck.add(key);
        else if (r.code === 'deleted') {
          // CONTRACTS §4: deletes win. Drop the entry (any version: a later local edit would be
          // rejected the same way) and let the server tombstone in `changes` land. Nothing to flag.
          await outbox.delete(key);
          stuck.delete(key);
        } else {
          await settle(key);
          stuck.delete(key);
          flaggedNow.push({ ...r, at: new Date().toISOString() });
        }
      }
      let roundPulled = 0;
      // Duplicate preset machines merged by the server (CONTRACTS §4 "Duplicate machines"):
      // re-point local state to the surviving machine before the tombstone lands.
      for (const m of res.changes.machines)
        if (m.mergedIntoId && m.mergedIntoId !== m.id) {
          await repointMachine(tx, m.id, m.mergedIntoId);
          await outbox.delete(outboxKey('machines', m.id)); // a merge is final, like any delete
        }
      for (const entity of ENTITY_NAMES)
        for (const rec of res.changes[entity]) {
          roundPulled++;
          if (await outbox.get(outboxKey(entity, rec.id))) continue; // a newer local edit wins when pushed
          await tx.objectStore(entity).put(rec as never);
        }
      if (flaggedNow.length) {
        const prev = ((await meta.get('flagged')) as FlaggedRejection[] | undefined) ?? [];
        await meta.put([...prev, ...flaggedNow].slice(-100), 'flagged');
      }
      await meta.put(res.cursor, 'cursor');
      const remaining = await outbox.count();
      await tx.done;

      accepted += roundAccepted;
      pulled += roundPulled;
      if (roundAccepted || roundPulled || flaggedNow.length) this.opts.onApplied?.();

      // Step 7.
      if (res.hasMore) continue;
      if (remaining > 0 && roundAccepted > 0) continue;
      break;
    }

    // Step 8: a missing_reference child whose parent is no longer queued will never succeed.
    if (stuck.size) await this.flagOrphans(stuck);
    return { ok: true, rounds, accepted, pulled };
  }

  private async flagOrphans(stuck: Set<string>) {
    const tx = this.db.transaction([...ENTITY_STORES, 'outbox', 'meta'], 'readwrite');
    const outbox = tx.objectStore('outbox');
    const flagged: FlaggedRejection[] = [];
    for (const key of stuck) {
      const entry = await outbox.get(key);
      if (!entry) continue;
      const rec = (await tx.objectStore(entry.entity).get(entry.id)) as AnyRecord | undefined;
      const parents = parentKeys(entry.entity, rec);
      let parentQueued = false;
      for (const p of parents) if (await outbox.get(p)) parentQueued = true;
      if (parentQueued) continue;
      await outbox.delete(key);
      flagged.push({
        entity: entry.entity,
        id: entry.id,
        code: 'missing_reference',
        retryable: false,
        message: 'Its bean, bag or machine never reached the server.',
        at: new Date().toISOString(),
      });
    }
    if (flagged.length) {
      const meta = tx.objectStore('meta');
      const prev = ((await meta.get('flagged')) as FlaggedRejection[] | undefined) ?? [];
      await meta.put([...prev, ...flagged].slice(-100), 'flagged');
    }
    await tx.done;
    if (flagged.length) this.opts.onApplied?.();
  }
}

/**
 * When to sync (CONTRACTS §4): on start, on `online`, ~1 s after local writes, periodically
 * while open, with exponential backoff after a retryable failure.
 */
export type SchedulerState = {
  running: boolean;
  lastError: SyncErrorInfo | null;
  lastSyncedAt: string | null;
  /** The server answered 401: syncing is paused (outbox kept) until a new access code is saved. */
  authRequired: boolean;
};

export class SyncScheduler {
  state: SchedulerState = { running: false, lastError: null, lastSyncedAt: null, authRequired: false };
  private listeners = new Set<(s: SchedulerState) => void>();
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private backoffMs = 0;
  private stopped = true;

  constructor(
    private engine: SyncEngine,
    private opts: { enabled: () => boolean; periodMs?: number; debounceMs?: number } = { enabled: () => true },
  ) {}

  subscribe(fn: (s: SchedulerState) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private set(patch: Partial<SchedulerState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  private onOnline = () => void this.now();
  private onVisible = () => {
    if (document.visibilityState === 'visible') void this.now();
  };

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    window.addEventListener('online', this.onOnline);
    document.addEventListener('visibilitychange', this.onVisible);
    this.interval = setInterval(() => {
      if (document.visibilityState !== 'hidden') void this.now();
    }, this.opts.periodMs ?? 60_000);
    void this.now();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener('online', this.onOnline);
    document.removeEventListener('visibilitychange', this.onVisible);
    for (const t of [this.debounce, this.retry]) if (t) clearTimeout(t);
    if (this.interval) clearInterval(this.interval);
  }

  /** After a local write: sync about a second later (edits in a burst become one push). */
  soon() {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.now(), this.opts.debounceMs ?? 1000);
  }

  /** After a new access code is saved: lift the 401 pause and sync at once. */
  resume(): Promise<SyncRunResult | null> {
    if (this.state.authRequired) this.set({ authRequired: false, lastError: null });
    return this.now();
  }

  async now(): Promise<SyncRunResult | null> {
    if (this.stopped || !this.opts.enabled() || this.state.authRequired) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    if (this.retry) {
      clearTimeout(this.retry);
      this.retry = null;
    }
    this.set({ running: true });
    const result = await this.engine.run();
    if (result.ok) {
      this.backoffMs = 0;
      this.set({ running: false, lastError: null, lastSyncedAt: new Date().toISOString() });
    } else if (result.error.status === 401) {
      // Not a network problem: no backoff retries. Keep the outbox and wait for a code.
      this.set({ running: false, lastError: result.error, authRequired: true });
    } else {
      this.set({ running: false, lastError: result.error });
      if (result.error.retryable && !this.stopped) {
        this.backoffMs = Math.min(this.backoffMs ? this.backoffMs * 2 : 5_000, 5 * 60_000);
        this.retry = setTimeout(() => void this.now(), this.backoffMs);
      }
    }
    return result;
  }
}
