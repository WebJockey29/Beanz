import { z } from 'zod';

/** Client-generatable record id (RFC 4122 UUID, e.g. `crypto.randomUUID()`). */
export const Id = z.uuid();
export type Id = z.infer<typeof Id>;

/** ISO-8601 timestamp with offset, as produced by `Date.prototype.toISOString()`. */
export const Timestamp = z.iso.datetime({ offset: true });
export type Timestamp = z.infer<typeof Timestamp>;

/** Calendar date `YYYY-MM-DD` (e.g. a roast date). */
export const IsoDate = z.iso.date();

/** Server-managed fields present on every synced record. */
export const RecordMeta = z.object({
  id: Id,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Soft-delete tombstone. `null` while the record is live. */
  deletedAt: Timestamp.nullable(),
});
export type RecordMeta = z.infer<typeof RecordMeta>;

export const ENTITY_NAMES = ['machines', 'beans', 'bags', 'shots'] as const;
export const EntityName = z.enum(ENTITY_NAMES);
export type EntityName = z.infer<typeof EntityName>;
