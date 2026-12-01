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

/**
 * Why a pushed record was refused, and what the client does about it:
 * - `validation_error`  invalid record (schema / cross-field rule). Not retryable: flag it for the user, drop from the queue.
 * - `forbidden`         the id belongs to another account. Not retryable: drop it.
 * - `missing_reference` a parent (bean/bag/machine) is not on the server *yet*. Retryable:
 *                       keep it queued and push again after the parent is accepted.
 * - `deleted`           the record was deleted on the server (deletes win). Not retryable: the
 *                       server's tombstone is included in `changes`; apply it and drop the edit.
 */
export const SYNC_REJECTION_CODES = ['validation_error', 'forbidden', 'missing_reference', 'deleted'] as const;
export type SyncRejectionCode = (typeof SYNC_REJECTION_CODES)[number];

export const SyncRejection = z.object({
  entity: EntityName,
  id: z.string(),
  /** One of SYNC_REJECTION_CODES (kept a string so older clients tolerate new codes). */
  code: z.string(),
  message: z.string(),
  /** true = keep the record queued and push it again later (only `missing_reference` today). */
  retryable: z.boolean().default(false),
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
  /** Pushed records the server refused. Re-push only those with `retryable: true`; see SYNC_REJECTION_CODES. */
  rejected: z.array(SyncRejection),
  /**
   * Server state of every record changed since `cursor` (incl. this push and tombstones), plus the
   * server tombstone of every record rejected as `deleted`. Apply each by id.
   */
  changes: z.object({
    machines: z.array(Machine),
    beans: z.array(Bean),
    bags: z.array(Bag),
    shots: z.array(Shot),
  }),
});
export type SyncResponse = z.infer<typeof SyncResponse>;
