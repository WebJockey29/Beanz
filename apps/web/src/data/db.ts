import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Bag, Bean, EntityName, Machine, Shot, SyncRejection } from '@beanz/shared';

/**
 * Local, offline-first store (docs/CONTRACTS.md §4 "How a client syncs").
 *
 * - `machines`, `beans`, `bags`, `shots`: latest known full record per id, server shape,
 *   tombstones kept (`deletedAt` set). The UI filters them out.
 * - `outbox`: one entry per dirty record, keyed `entity:id`. Holds ids + a version, never payloads.
 * - `meta`: sync cursor, flagged rejections and device-local preferences (active machine, current bag).
 */
export type EntityRecord = { machines: Machine; beans: Bean; bags: Bag; shots: Shot };
export type AnyRecord = EntityRecord[EntityName];

export interface OutboxEntry {
  key: string;
  entity: EntityName;
  id: string;
  /** Bumped on every local edit; the outbox is settled only if it still equals the version sent. */
  version: number;
  /** ms since epoch of the first queueing (batch order within an entity). */
  queuedAt: number;
}

export interface FlaggedRejection extends SyncRejection {
  at: string;
}

export interface MetaValues {
  cursor: string | null;
  flagged: FlaggedRejection[];
  activeMachineId: string | null;
  /** machineId → bagId being brewed on it. */
  currentBags: Record<string, string>;
  /** Set when the person skipped onboarding, so Brew stops redirecting to /welcome. */
  onboardingSkipped: boolean;
  /** Demo seed (`?seed=demo`): local-only fixture data; network sync is off for this device. */
  demo: boolean;
}
export type MetaKey = keyof MetaValues;

export const META_DEFAULTS: MetaValues = {
  cursor: null,
  flagged: [],
  activeMachineId: null,
  currentBags: {},
  onboardingSkipped: false,
  demo: false,
};

export interface BeanzDB extends DBSchema {
  machines: { key: string; value: Machine };
  beans: { key: string; value: Bean };
  bags: { key: string; value: Bag };
  shots: { key: string; value: Shot };
  outbox: { key: string; value: OutboxEntry };
  meta: { key: string; value: unknown };
}

export type Db = IDBPDatabase<BeanzDB>;

export const DB_NAME = 'beanz';
export const ENTITY_STORES = ['machines', 'beans', 'bags', 'shots'] as const satisfies readonly EntityName[];

export function openBeanzDb(name = DB_NAME): Promise<Db> {
  return openDB<BeanzDB>(name, 1, {
    upgrade(db) {
      for (const s of ENTITY_STORES) db.createObjectStore(s, { keyPath: 'id' });
      db.createObjectStore('outbox', { keyPath: 'key' });
      db.createObjectStore('meta');
    },
  });
}

export const outboxKey = (entity: EntityName, id: string) => `${entity}:${id}`;

export async function getMeta<K extends MetaKey>(db: Db, key: K): Promise<MetaValues[K]> {
  const v = await db.get('meta', key);
  return (v === undefined ? META_DEFAULTS[key] : v) as MetaValues[K];
}

export async function setMeta<K extends MetaKey>(db: Db, key: K, value: MetaValues[K]): Promise<void> {
  await db.put('meta', value, key);
}
