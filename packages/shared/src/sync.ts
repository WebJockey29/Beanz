import { z } from 'zod';
import { EntityName, Id, Timestamp } from './common';
import { Bag, BagFields, Bean, BeanFields, Machine, MachineFields, Shot, ShotFields } from './entities';

/**
 * A record as pushed by a client: full field set + client id + tombstone.
 * `updatedAt` is the client's edit time; it is informational only. The server
 * orders writes by the time it *receives* them (last-write-wins).
 */
const pushMeta = {
  id: Id,
  deletedAt: Timestamp.nullable().default(null),
  updatedAt: Timestamp.optional(),
};

export const MachinePush = MachineFields.extend(pushMeta);
export const BeanPush = BeanFields.extend(pushMeta);
export const BagPush = BagFields.extend(pushMeta);
export const ShotPush = ShotFields.extend(pushMeta);
export type MachinePush = z.input<typeof MachinePush>;
export type BeanPush = z.input<typeof BeanPush>;
export type BagPush = z.input<typeof BagPush>;
export type ShotPush = z.input<typeof ShotPush>;

/** Max records per push (all entities combined) and per pull page. */
export const SYNC_MAX_PUSH = 500;
export const SYNC_PULL_LIMIT = 500;

export const SyncRequest = z.object({
  /** Opaque cursor from the previous response; `null` for a full pull. */
  cursor: z.string().max(40).nullable(),
  changes: z
    .object({
      machines: z.array(MachinePush).default([]),
      beans: z.array(BeanPush).default([]),
      bags: z.array(BagPush).default([]),
      shots: z.array(ShotPush).default([]),
    })
    .default({ machines: [], beans: [], bags: [], shots: [] }),
});
export type SyncRequest = z.input<typeof SyncRequest>;

export const SyncRejection = z.object({
  entity: EntityName,
  id: z.string(),
  code: z.string(),
  message: z.string(),
});
export type SyncRejection = z.infer<typeof SyncRejection>;

export const SyncResponse = z.object({
  /** Pass back as `cursor` on the next sync. */
  cursor: z.string(),
  /** true if more pulled changes are waiting: sync again immediately with the new cursor. */
  hasMore: z.boolean(),
  /** Ids from this push that were stored. */
  accepted: z.object({
    machines: z.array(Id),
    beans: z.array(Id),
    bags: z.array(Id),
    shots: z.array(Id),
  }),
  /** Pushed records the server refused (validation, unknown reference, ...). Do not retry unchanged. */
  rejected: z.array(SyncRejection),
  /** Server state of every record changed since `cursor` (incl. this push and tombstones). */
  changes: z.object({
    machines: z.array(Machine),
    beans: z.array(Bean),
    bags: z.array(Bag),
    shots: z.array(Shot),
  }),
});
export type SyncResponse = z.infer<typeof SyncResponse>;
