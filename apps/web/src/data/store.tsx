import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Bag, Bean, BeanCreate, Machine, MachineFields, Shot } from '@beanz/shared';
import { hasAccessToken, setAccessToken as saveAccessToken } from '../lib/access';
import { getMeta, openBeanzDb, setMeta, type Db, type FlaggedRejection, type MetaValues } from './db';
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
  logShot: (fields: ShotInputFields) => Promise<Shot>;
  removeShot: (id: string) => Promise<void>;
  skipOnboarding: () => Promise<void>;
  dismissFlagged: () => Promise<void>;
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

/** The machine being brewed on, its current bag and that bag's bean. */
export function useBrewContext() {
  const data = useData();
  const machine = data.machines.find((m) => m.id === data.meta.activeMachineId) ?? data.machines[0] ?? null;
  let bag: Bag | null = null;
  if (machine) {
    const id = data.meta.currentBags[machine.id];
    bag =
      data.bags.find((b) => b.id === id) ??
      data.bags.filter((b) => b.machineId === machine.id && !b.finishedAt).at(-1) ??
      null;
  }
  const bean = bag ? (data.beans.find((b) => b.id === bag!.beanId) ?? null) : null;
  return { data, machine, bag, bean };
}

