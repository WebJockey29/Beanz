import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Sync status shown in the header. Phase 0: online/offline is real (navigator.onLine),
 * the pending count is mock. Phase 2 wires this to the IndexedDB queue + POST /api/sync.
 * `?offline=1` and `?sync=pending|syncing|error` force a state for review/e2e.
 */
export type SyncPhase = 'synced' | 'pending' | 'syncing' | 'offline' | 'error';

type SyncState = { phase: SyncPhase; pending: number; online: boolean; lastSyncedAt: string | null };

const SyncContext = createContext<SyncState>({ phase: 'synced', pending: 0, online: true, lastSyncedAt: null });

export function SyncProvider({ children }: { children: ReactNode }) {
  const [params] = useSearchParams();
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
  const value = useMemo<SyncState>(() => {
    const isOnline = online && !forcedOffline;
    if (!isOnline) return { phase: 'offline', pending: 2, online: false, lastSyncedAt: '2026-12-01T07:42:00.000Z' };
    if (forced === 'pending') return { phase: 'pending', pending: 2, online: true, lastSyncedAt: '2026-12-01T07:42:00.000Z' };
    if (forced === 'syncing') return { phase: 'syncing', pending: 2, online: true, lastSyncedAt: '2026-12-01T07:42:00.000Z' };
    if (forced === 'error') return { phase: 'error', pending: 2, online: true, lastSyncedAt: '2026-12-01T07:42:00.000Z' };
    return { phase: 'synced', pending: 0, online: true, lastSyncedAt: '2026-12-01T07:42:00.000Z' };
  }, [online, forcedOffline, forced]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export const useSync = () => useContext(SyncContext);
