import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useOptionalData } from '../data/store';

/**
 * Sync status shown in the header, from the real IndexedDB outbox and sync scheduler
 * (src/data). `?offline=1` and `?sync=pending|syncing|error` still force a state for
 * design review and e2e.
 */
/** `locked`: the server needs an access code (401); changes stay on the phone meanwhile. */
export type SyncPhase = 'synced' | 'pending' | 'syncing' | 'offline' | 'error' | 'locked';

type SyncState = { phase: SyncPhase; pending: number; online: boolean; lastSyncedAt: string | null; flagged: number };

const SyncContext = createContext<SyncState>({ phase: 'synced', pending: 0, online: true, lastSyncedAt: null, flagged: 0 });

export function SyncProvider({ children }: { children: ReactNode }) {
  const [params] = useSearchParams();
  const ctx = useOptionalData();
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const forcedOffline = params.get('offline') === '1';
  const forced = params.get('sync');
  const pending = ctx?.data.pending ?? 0;
  const flagged = ctx?.data.meta.flagged.length ?? 0;
  const running = ctx?.sync.running ?? false;
  const lastError = ctx?.sync.lastError ?? null;
  const lastSyncedAt = ctx?.sync.lastSyncedAt ?? null;
  const locked = ctx?.sync.authRequired ?? false;

  const value = useMemo<SyncState>(() => {
    const isOnline = online && !forcedOffline;
    const base = { pending, online: isOnline, lastSyncedAt, flagged };
    if (!isOnline) return { ...base, phase: 'offline' };
    if (locked || forced === 'locked') return { ...base, phase: 'locked' };
    if (forced === 'pending') return { ...base, phase: 'pending', pending: pending || 2 };
    if (forced === 'syncing') return { ...base, phase: 'syncing', pending: pending || 2 };
    if (forced === 'error') return { ...base, phase: 'error', pending: pending || 2 };
    if (flagged > 0) return { ...base, phase: 'error', pending: pending + flagged };
    if (lastError && pending > 0) return { ...base, phase: 'error' };
    if (running && pending > 0) return { ...base, phase: 'syncing' };
    if (pending > 0) return { ...base, phase: 'pending' };
    return { ...base, phase: 'synced' };
  }, [online, forcedOffline, forced, pending, flagged, running, lastError, lastSyncedAt, locked]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export const useSync = () => useContext(SyncContext);
