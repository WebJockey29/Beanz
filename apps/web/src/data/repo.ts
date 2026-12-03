import {
  MACHINE_DEFAULTS,
  type Bag,
  type Bean,
  type BeanCreate,
  type EntityName,
  type Machine,
  type MachineFields,
  type Shot,
  type ShotFields,
} from '@beanz/shared';
import { outboxKey, type Db, type EntityRecord } from './db';

/**
 * Local writes (CONTRACTS §4 "Local write"): in ONE IndexedDB transaction, put the full record
 * in its store and upsert its outbox entry with `version + 1`. Online or not, the UI only ever
 * writes here; the sync engine drains the outbox.
 */
export async function writeRecord<E extends EntityName>(db: Db, entity: E, record: EntityRecord[E]): Promise<EntityRecord[E]> {
  const tx = db.transaction([entity, 'outbox'], 'readwrite');
  const outbox = tx.objectStore('outbox');
  const key = outboxKey(entity, record.id);
  const prev = await outbox.get(key);
  await Promise.all([
    tx.objectStore(entity).put(record as never),
    outbox.put({ key, entity, id: record.id, version: (prev?.version ?? 0) + 1, queuedAt: prev?.queuedAt ?? Date.now() }),
    tx.done,
  ]);
  return record;
}

const now = () => new Date().toISOString();
const uuid = (): string => crypto.randomUUID();
const meta = (id: string = uuid()) => {
  const t = now();
  return { id, createdAt: t, updatedAt: t, deletedAt: null };
};

/** Edits keep `createdAt`; `updatedAt` is informational (the server stamps its own). */
async function patch<E extends EntityName>(db: Db, entity: E, id: string, changes: Partial<EntityRecord[E]>): Promise<EntityRecord[E]> {
  const current = (await db.get(entity, id)) as EntityRecord[E] | undefined;
  if (!current) throw new Error(`${entity} ${id} not found`);
  return writeRecord(db, entity, { ...current, ...changes, id, updatedAt: now() });
}

/** Soft delete: the tombstone syncs like any other edit (deletes win on the server). */
export async function deleteRecord(db: Db, entity: EntityName, id: string): Promise<void> {
  const current = await db.get(entity, id);
  if (!current || current.deletedAt) return;
  await writeRecord(db, entity, { ...current, deletedAt: now(), updatedAt: now() } as never);
}

export type MachineInputFields = Omit<MachineFields, 'learnedParams'> & { learnedParams?: MachineFields['learnedParams'] };

export function createMachine(db: Db, fields: Partial<MachineFields> & Pick<MachineFields, 'name' | 'scaleMin' | 'scaleMax'>, id?: string) {
  const m: Machine = { ...MACHINE_DEFAULTS, learnedParams: null, ...fields, ...meta(id) } as Machine;
  return writeRecord(db, 'machines', m);
}

export const updateMachine = (db: Db, id: string, changes: Partial<MachineFields>) => patch(db, 'machines', id, changes);

export function createBean(db: Db, fields: BeanCreate) {
  const { id, ...rest } = fields;
  const bean: Bean = {
    roaster: null,
    origin: null,
    region: null,
    altitudeM: null,
    variety: null,
    process: null,
    roastLevel: null,
    roastDate: null,
    tastingNotes: [],
    source: 'manual',
    scanImageRef: null,
    extractionConfidence: null,
    ...rest,
    ...meta(id),
  };
  return writeRecord(db, 'beans', bean);
}

export const updateBean = (db: Db, id: string, changes: Partial<Bean>) => patch(db, 'beans', id, changes);

export function openBag(db: Db, beanId: string, machineId: string | null) {
  const m = meta();
  const bag: Bag = { beanId, machineId, openedAt: m.createdAt, finishedAt: null, ...m };
  return writeRecord(db, 'bags', bag);
}

export const updateBag = (db: Db, id: string, changes: Partial<Bag>) => patch(db, 'bags', id, changes);

export type ShotInputFields = Omit<ShotFields, 'pulledAt'> & { pulledAt?: string };

export function createShot(db: Db, fields: ShotInputFields) {
  const m = meta();
  const shot: Shot = { secondarySetting: null, ...fields, pulledAt: fields.pulledAt ?? m.createdAt, ...m };
  return writeRecord(db, 'shots', shot);
}
