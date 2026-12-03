import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Bag, Bean, BeanCreate, EntityName, Machine, MachineFields, Shot } from '@beanz/shared';
import { hasAccessToken, setAccessToken as saveAccessToken } from '../lib/access';
import { getMeta, openBeanzDb, outboxKey, setMeta, type Db, type FlaggedRejection, type MetaValues } from './db';
import type { ShotInputFields } from './repo';
import type { SchedulerState, SyncScheduler } from './sync-engine';

/*
 * Code-splitting: everything that needs `@beanz/shared` at runtime (zod schemas, the typed API
 * client), the sync engine and `@beanz/model` loads on demand, so the entry chunk is React, the
 * router, IndexedDB access and the shell. The sync engine is requested on mount, in parallel
 * with the first screen.
 */
const loadRepo = () => import('./repo');
const loadSync = () => Promise.all([import('./sync-engine'), import('./api')]);

/**
 * App-wide data: an in-memory snapshot of the IndexedDB store (live records only), reloaded
 * after every local write and every sync round, plus the actions screens call. Screens never
 * talk to the API; the scheduler drains the outbox in the background.
 */
export type Snapshot = {
  ready: boolean;
  error: string | null;
  /**
   * The first sync round after start has finished (ok or failed), or can't happen (offline,
   * demo, timed out). Until then an empty local store may just not have pulled yet, so "no
   * machine → onboarding" must wait for this (a second device would otherwise onboard again).
   */
  firstSyncSettled: boolean;
  machines: Machine[];
  beans: Bean[];
  bags: Bag[];
  shots: Shot[];
  pending: number;
  meta: Pick<MetaValues, 'activeMachineId' | 'currentBags' | 'onboardingSkipped' | 'demo' | 'flagged'>;
};

/** How long Brew waits for the first pull before treating an empty store as a new device. */
export const FIRST_SYNC_TIMEOUT_MS = 6_000;

const EMPTY: Snapshot = {
  ready: false,
  error: null,
  firstSyncSettled: false,
  machines: [],
  beans: [],
  bags: [],
  shots: [],
  pending: 0,
  meta: { activeMachineId: null, currentBags: {}, onboardingSkipped: false, demo: false, flagged: [] },
};

const live = <T extends { deletedAt: string | null }>(xs: T[]) => xs.filter((x) => !x.deletedAt);
const byCreated = <T extends { createdAt: string }>(a: T, b: T) => a.createdAt.localeCompare(b.createdAt);

async function load(db: Db): Promise<Omit<Snapshot, 'ready' | 'error' | 'firstSyncSettled'>> {
  const [machines, beans, bags, shots, pending, activeMachineId, currentBags, onboardingSkipped, demo, flagged] = await Promise.all([
    db.getAll('machines'),
    db.getAll('beans'),
    db.getAll('bags'),
    db.getAll('shots'),
    db.count('outbox'),
    getMeta(db, 'activeMachineId'),
    getMeta(db, 'currentBags'),
    getMeta(db, 'onboardingSkipped'),
    getMeta(db, 'demo'),
    getMeta(db, 'flagged'),
  ]);
  return {
    machines: live(machines).sort(byCreated),
    beans: live(beans).sort(byCreated).reverse(),
    bags: live(bags).sort(byCreated),
    shots: live(shots).sort((a, b) => a.pulledAt.localeCompare(b.pulledAt)),
    pending,
    meta: { activeMachineId, currentBags, onboardingSkipped, demo, flagged },
  };
}

export type MachineDraftFields = Partial<MachineFields> & Pick<MachineFields, 'name' | 'scaleMin' | 'scaleMax'>;

export type DataActions = {
  addMachine: (fields: MachineDraftFields, opts?: { activate?: boolean }) => Promise<Machine>;
  saveMachine: (id: string, fields: Partial<MachineFields>) => Promise<Machine>;
  removeMachine: (id: string) => Promise<void>;
  activateMachine: (id: string) => Promise<void>;
  /** Save a bean and open a bag of it on the active machine (it becomes the one being brewed). */
  addBean: (fields: BeanCreate) => Promise<{ bean: Bean; bag: Bag }>;
  /** Brew this bean on the active machine: reuse its open bag there, or open one. */
  brewBean: (beanId: string) => Promise<Bag>;
  /** Edit a bean's label profile (every bag of it uses the new details). */
  saveBean: (id: string, fields: Partial<BeanCreate>) => Promise<Bean>;
  /** Mark a bag finished (`finishedAt` = now). It stays in History and keeps teaching the model. */
  finishBag: (bagId: string) => Promise<void>;
  /** Undo a finish: the bag is open again and becomes the machine's current bag. */
  reopenBag: (bagId: string) => Promise<void>;
  logShot: (fields: ShotInputFields) => Promise<Shot>;
  removeShot: (id: string) => Promise<void>;
  skipOnboarding: () => Promise<void>;
  dismissFlagged: () => Promise<void>;
  /** A record the server refused (CONTRACTS §4 flagged): queue it again and sync. */
  retryFlagged: (entity: EntityName, id: string) => Promise<void>;
  /**
   * Drop the local change: take the server's copy back (or remove the record if the server never
   * had it). Needs the server; throws when it can't be reached.
   */
  discardFlagged: (entity: EntityName, id: string) => Promise<void>;
  syncNow: () => Promise<void>;
  /** Check a code against the server, save it on success and resume syncing. */
  saveAccessCode: (code: string) => Promise<import('./api').AccessCheck>;
  forgetAccessCode: () => void;
  openAccessSheet: () => void;
  closeAccessSheet: () => void;
};

/** Access code state (CONTRACTS §5): `required` = the server answered 401. */
export type AccessState = { hasCode: boolean; required: boolean; sheetOpen: boolean };

type Ctx = { data: Snapshot; actions: DataActions; sync: SchedulerState; access: AccessState };

const DataContext = createContext<Ctx | null>(null);

export function DataProvider({ children, dbName }: { children: ReactNode; dbName?: string }) {
  const [data, setData] = useState<Snapshot>(EMPTY);
  const [sync, setSync] = useState<SchedulerState>({ running: false, lastError: null, lastSyncedAt: null, authRequired: false });
  const [hasCode, setHasCode] = useState(hasAccessToken);
  const [sheetOpen, setSheetOpen] = useState(false);
  const dbRef = useRef<Promise<Db> | null>(null);
  const schedRef = useRef<SyncScheduler | null>(null);
  const demoRef = useRef(false);
  const settledRef = useRef(false);

  const reload = useCallback(async () => {
    const db = await dbRef.current!;
    // Read the flag before loading: a reload that started before the pull landed must not
    // pair pre-pull (empty) data with "settled".
    const settled = settledRef.current;
    const next = await load(db);
    demoRef.current = next.meta.demo;
    setData((prev) => ({ ...next, ready: true, error: null, firstSyncSettled: settled || prev.firstSyncSettled }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const dbP = (dbRef.current ??= openBeanzDb(dbName));
    let sched: SyncScheduler | null = null;
    let unsub = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    settledRef.current = false;
    const settle = () => {
      if (settledRef.current || cancelled) return;
      settledRef.current = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('offline', settle);
      void reload(); // reads the store after the first run applied its pull
    };
    (async () => {
      try {
        const db = await dbP;
        if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('seed') === 'demo') await (await import('./seed')).seedDemo(db);
        if (cancelled) return;
        await reload();
        const [{ SyncEngine, SyncScheduler }, { apiClient }] = await loadSync();
        if (cancelled) return;
        const engine = new SyncEngine(db, apiClient, { onApplied: () => void reload() });
        sched = new SyncScheduler(engine, { enabled: () => !demoRef.current });
        schedRef.current = sched;
        let wasBlocked = false;
        unsub = sched.subscribe((s) => {
          setSync(s);
          // A fresh 401: open the access code sheet once (it stays reachable from the badge and Machines).
          if (s.authRequired && !wasBlocked) setSheetOpen(true);
          wasBlocked = s.authRequired;
          if (!s.running) settle(); // the first run finished, ok or not
          void reload(); // pending count changes when a run settles
        });
        window.addEventListener('offline', settle);
        timer = setTimeout(settle, FIRST_SYNC_TIMEOUT_MS);
        sched.start();
        // start() runs a round synchronously up to the request; if none began (offline, demo
        // mode, sync disabled) there is nothing to wait for.
        if (!sched.state.running) settle();
      } catch (e) {
        if (!cancelled) setData((d) => ({ ...d, ready: true, firstSyncSettled: true, error: e instanceof Error ? e.message : 'Storage unavailable' }));
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('offline', settle);
      unsub();
      sched?.stop();
    };
  }, [dbName, reload]);

  const actions = useMemo<DataActions>(() => {
    const db = () => dbRef.current!;
    const after = async () => {
      await reload();
      schedRef.current?.soon();
    };
    /** Refresh the machine's learned params cache (MODEL.md §3.6) so other devices start from it. */
    const refreshLearned = async (d: Db, machineId: string) => {
      try {
        const machine = await d.get('machines', machineId);
        if (machine && !machine.deletedAt) {
          const all = { bags: await d.getAll('bags'), beans: await d.getAll('beans'), shots: await d.getAll('shots') };
          const [{ relearn }, { updateMachine }] = await Promise.all([import('./brew'), loadRepo()]);
          await updateMachine(d, machine.id, { learnedParams: relearn(machine, all) });
        }
      } catch {
        // A learning failure must never lose the shot; predict() recomputes from shots anyway.
      }
    };
    const currentBagFor = async (d: Db, machineId: string, beanId: string) => {
      const bags = (await d.getAll('bags')).filter((b) => !b.deletedAt && b.beanId === beanId && b.machineId === machineId && !b.finishedAt);
      bags.sort(byCreated);
      return bags.at(-1) ?? (await (await loadRepo()).openBag(d, beanId, machineId));
    };
    const setCurrent = async (d: Db, machineId: string, bagId: string) => {
      const map = await getMeta(d, 'currentBags');
      await setMeta(d, 'currentBags', { ...map, [machineId]: bagId });
    };
    return {
      async addMachine(fields, opts) {
        const d = await db();
        const { createMachine } = await loadRepo();
        const m = await createMachine(d, fields, crypto.randomUUID());
        if (opts?.activate || !(await getMeta(d, 'activeMachineId'))) await setMeta(d, 'activeMachineId', m.id);
        await after();
        return m;
      },
      async saveMachine(id, fields) {
        const { updateMachine } = await loadRepo();
        const m = await updateMachine(await db(), id, fields);
        await after();
        return m;
      },
      async removeMachine(id) {
        const d = await db();
        const { deleteRecord } = await loadRepo();
        await deleteRecord(d, 'machines', id);
        if ((await getMeta(d, 'activeMachineId')) === id) {
          const next = (await d.getAll('machines')).filter((m) => !m.deletedAt).sort(byCreated)[0];
          await setMeta(d, 'activeMachineId', next?.id ?? null);
        }
        await after();
      },
      async activateMachine(id) {
        await setMeta(await db(), 'activeMachineId', id);
        await reload();
      },
      async addBean(fields) {
        const d = await db();
        const { createBean, openBag } = await loadRepo();
        const bean = await createBean(d, fields);
        const machineId = await getMeta(d, 'activeMachineId');
        const bag = await openBag(d, bean.id, machineId);
        if (machineId) await setCurrent(d, machineId, bag.id);
        await after();
        return { bean, bag };
      },
      async brewBean(beanId) {
        const d = await db();
        const machineId = await getMeta(d, 'activeMachineId');
        if (!machineId) throw new Error('No machine');
        const bag = await currentBagFor(d, machineId, beanId);
        await setCurrent(d, machineId, bag.id);
        await after();
        return bag;
      },
      async saveBean(id, fields) {
        const d = await db();
        const { updateBean } = await loadRepo();
        const bean = await updateBean(d, id, fields);
        // Roast level, process, altitude… are model features: refresh the cache of machines that used it.
        const machineIds = new Set((await d.getAll('bags')).filter((b) => b.beanId === id && b.machineId).map((b) => b.machineId!));
        for (const m of machineIds) await refreshLearned(d, m);
        await after();
        return bean;
      },
      async finishBag(bagId) {
        const d = await db();
        const { updateBag } = await loadRepo();
        const bag = await updateBag(d, bagId, { finishedAt: new Date().toISOString() });
        // Keep it as the machine's current bag so Brew can ask for the next one.
        if (bag.machineId) await setCurrent(d, bag.machineId, bag.id);
        await after();
      },
      async reopenBag(bagId) {
        const d = await db();
        const { updateBag } = await loadRepo();
        const bag = await updateBag(d, bagId, { finishedAt: null });
        if (bag.machineId) await setCurrent(d, bag.machineId, bag.id);
        await after();
      },
      async logShot(fields) {
        const d = await db();
        const { createShot } = await loadRepo();
        const shot = await createShot(d, fields);
        await refreshLearned(d, fields.machineId);
        await after();
        return shot;
      },
      async removeShot(id) {
        const d = await db();
        const { deleteRecord } = await loadRepo();
        const shot = await d.get('shots', id);
        await deleteRecord(d, 'shots', id);
        // The deleted shot no longer teaches the model: refresh the cache; Brew's recommendation
        // recomputes from the remaining (live) shots on reload.
        if (shot) await refreshLearned(d, shot.machineId);
        await after();
      },
      async skipOnboarding() {
        await setMeta(await db(), 'onboardingSkipped', true);
        await reload();
      },
      async dismissFlagged() {
        await setMeta(await db(), 'flagged', [] as FlaggedRejection[]);
        await reload();
      },
      async retryFlagged(entity, id) {
        const d = await db();
        const rec = await d.get(entity, id);
        if (rec) {
          const { writeRecord } = await loadRepo();
          await writeRecord(d, entity, rec as never);
        }
        await setMeta(d, 'flagged', (await getMeta(d, 'flagged')).filter((f) => !(f.entity === entity && f.id === id)));
        await after();
      },
      async discardFlagged(entity, id) {
        const d = await db();
        const [{ apiClient }, { ApiError }] = await Promise.all([import('./api'), import('@beanz/shared')]);
        let server: unknown = null;
        try {
          server = await apiClient[entity].get(id);
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 404) throw e; // offline / server down: keep everything
        }
        const before = (await d.get(entity, id)) as { machineId?: string } | undefined;
        const tx = d.transaction([entity, 'outbox', 'meta'], 'readwrite');
        if (server) await tx.objectStore(entity).put(server as never);
        else await tx.objectStore(entity).delete(id); // the server never had it
        await tx.objectStore('outbox').delete(outboxKey(entity, id));
        const flagged = ((await tx.objectStore('meta').get('flagged')) as FlaggedRejection[] | undefined) ?? [];
        await tx.objectStore('meta').put(flagged.filter((f) => !(f.entity === entity && f.id === id)), 'flagged');
        await tx.done;
        if (entity === 'shots' && before?.machineId) await refreshLearned(d, before.machineId);
        await after();
      },
      async syncNow() {
        await schedRef.current?.now();
      },
      async saveAccessCode(code) {
        const { checkAccessCode } = await import('./api');
        const result = await checkAccessCode(code);
        if (!result.ok) return result;
        saveAccessToken(code);
        setHasCode(true);
        setSheetOpen(false);
        void schedRef.current?.resume();
        return result;
      },
      forgetAccessCode() {
        saveAccessToken(null);
        setHasCode(false);
      },
      openAccessSheet: () => setSheetOpen(true),
      closeAccessSheet: () => setSheetOpen(false),
    };
  }, [reload]);

  const access = useMemo<AccessState>(() => ({ hasCode, required: sync.authRequired, sheetOpen }), [hasCode, sync.authRequired, sheetOpen]);
  const value = useMemo(() => ({ data, actions, sync, access }), [data, actions, sync, access]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

function useCtx() {
  const c = useContext(DataContext);
  if (!c) throw new Error('useData must be used inside <DataProvider>');
  return c;
}

export const useData = () => useCtx().data;
export const useActions = () => useCtx().actions;
export const useSyncState = () => useCtx().sync;
export const useAccess = () => useCtx().access;
/** For components rendered both inside and outside the provider (e.g. tests). */
export const useOptionalData = () => useContext(DataContext);

/**
 * The machine being brewed on, its current bag and that bag's bean. When the current bag was
 * just finished, `bag`/`bean` are null and `finishedBag`/`finishedBean` say which one, so Brew
 * can ask for the next bag instead of quietly switching to another open one.
 */
export function useBrewContext() {
  const data = useData();
  const machine = data.machines.find((m) => m.id === data.meta.activeMachineId) ?? data.machines[0] ?? null;
  let bag: Bag | null = null;
  let finishedBag: Bag | null = null;
  if (machine) {
    const id = data.meta.currentBags[machine.id];
    const current = data.bags.find((b) => b.id === id);
    if (current?.finishedAt) finishedBag = current;
    else bag = current ?? data.bags.filter((b) => b.machineId === machine.id && !b.finishedAt).at(-1) ?? null;
  }
  const beanOf = (b: Bag | null) => (b ? (data.beans.find((x) => x.id === b.beanId) ?? null) : null);
  return { data, machine, bag, bean: beanOf(bag), finishedBag, finishedBean: beanOf(finishedBag) };
}

/** Sync problems (non-retryable rejections) by record: `entity:id` → the latest one. */
export function useRecordProblems() {
  const flagged = useData().meta.flagged;
  return useMemo(() => {
    const map = new Map<string, FlaggedRejection>();
    for (const f of flagged) map.set(outboxKey(f.entity as EntityName, f.id), f);
    return map;
  }, [flagged]);
}
