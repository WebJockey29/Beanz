import { Hono } from 'hono';
import { and, asc, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  BagPush,
  BeanPush,
  ENTITY_NAMES,
  type EntityName,
  MachinePush,
  ShotPush,
  SYNC_MAX_PUSH,
  SYNC_PULL_LIMIT,
  type SyncRejection,
  type SyncRejectionCode,
  type SyncResponse,
  machineRangeIssues,
} from '@beanz/shared';
import type { AppEnv } from '../app';
import { afterResponse } from '../background';
import { lockUser } from '../db/lock';
import { BAG_REFS, loadParents, SHOT_REFS, type Ref, type Tx } from '../db/refs';
import { bagDto, beanDto, machineDto, shotDto } from '../db/mappers';
import { bags, beans, machines, nextSeq, shots } from '../db/schema';
import { refreshLearnedParams } from '../db/learned';
import { stableJson } from '../db/stable-json';
import { HttpError } from '../errors';
import { formatIssues, jsonBody } from '../validate';


/**
 * Server-side envelope: records are validated one by one so a single bad
 * record is rejected without failing the whole batch.
 */
const SyncEnvelope = z.object({
  cursor: z
    .string()
    .regex(/^\d{1,19}$/, 'cursor must be a value returned by a previous sync')
    .nullable(),
  changes: z
    .object({
      machines: z.array(z.unknown()).default([]),
      beans: z.array(z.unknown()).default([]),
      bags: z.array(z.unknown()).default([]),
      shots: z.array(z.unknown()).default([]),
    })
    .default({ machines: [], beans: [], bags: [], shots: [] }),
});

interface EntitySpec {
  table: typeof machines | typeof beans | typeof bags | typeof shots;
  schema: z.ZodType<Record<string, unknown> & { id: string; deletedAt: string | null }>;
  /** Extra cross-field rules beyond the Zod schema. */
  check?: (rec: any) => string[];
  /** Foreign keys that must point at the same user's records (soft-deleted parents are fine). */
  refs: Ref[];
  /** Push record → column values (excluding id/user/meta). */
  toRow: (rec: any) => Record<string, unknown>;
  toDto: (row: any) => unknown;
}

const ts = (v: string | null | undefined) => (v ? new Date(v) : null);

/**
 * Drops undefined values. Optional fields added after v0.1 (isDecaf, frozen, secondarySetting)
 * may be absent from an older client's push: absent means "keep the stored value" (the column
 * default on insert), never "clear it".
 */
const defined = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// Order matters: parents before children so a single push can create a whole tree.
const SPECS: Record<EntityName, EntitySpec> = {
  machines: {
    table: machines,
    schema: MachinePush as never,
    check: machineRangeIssues,
    refs: [],
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, ...fields }) => defined(fields),
    toDto: machineDto,
  },
  beans: {
    table: beans,
    schema: BeanPush as never,
    refs: [],
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, ...fields }) => defined(fields),
    toDto: beanDto,
  },
  bags: {
    table: bags,
    schema: BagPush as never,
    refs: BAG_REFS,
    toRow: (r) =>
      defined({
        beanId: r.beanId,
        machineId: r.machineId,
        openedAt: ts(r.openedAt),
        finishedAt: ts(r.finishedAt),
        frozen: r.frozen,
      }),
    toDto: bagDto,
  },
  shots: {
    table: shots,
    schema: ShotPush as never,
    refs: SHOT_REFS,
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, pulledAt, ...fields }) => defined({ ...fields, pulledAt: ts(pulledAt) }),
    toDto: shotDto,
  },
};

/** Comparable form of a column value: dates by instant, JSON by sorted keys (jsonb reorders keys). */
function norm(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'object') return stableJson(v);
  return v;
}
const sameContent = (row: Record<string, unknown>, values: Record<string, unknown>) =>
  Object.keys(values).every((k) => norm(row[k]) === norm(values[k]));

type Row = Record<string, unknown> & { id: string; userId: string; deletedAt: Date | null };

/** Machine columns that are not "config": excluded when deciding whether two machines are duplicates. */
const NOT_CONFIG = new Set(['learnedParams', 'deletedAt', 'mergedIntoId']);

/**
 * Duplicate-machine merge (CONTRACTS.md §4 "Duplicate machines"). A device that has never
 * completed a sync (`cursor: null`) and onboarded offline may push a new preset machine that
 * already exists for this user. If a live, unmerged machine of this user has the same `presetId`
 * and identical config, return it (oldest first): the pushed one is stored as a merged tombstone.
 */
async function findMergeTarget(tx: Tx, userId: string, fields: Record<string, unknown>) {
  const presetId = fields.presetId;
  if (typeof presetId !== 'string') return undefined;
  const candidates = await tx
    .select()
    .from(machines)
    .where(
      and(
        eq(machines.userId, userId),
        eq(machines.presetId, presetId),
        isNull(machines.deletedAt),
        isNull(machines.mergedIntoId),
      ),
    )
    .orderBy(asc(machines.createdAt), asc(machines.id));
  return candidates.find((m) =>
    Object.keys(fields).every(
      (k) => NOT_CONFIG.has(k) || norm((m as Record<string, unknown>)[k]) === norm(fields[k]),
    ),
  );
}

/** Re-points `machineId` of pushed bags/shots that reference a merged machine to its target. */
async function resolveMergedMachines(tx: Tx, userId: string, recs: Record<string, unknown>[]) {
  const ids = [...new Set(recs.map((r) => r.machineId).filter((v): v is string => typeof v === 'string'))];
  if (!ids.length) return;
  const merged = await tx
    .select({ id: machines.id, target: machines.mergedIntoId })
    .from(machines)
    .where(and(inArray(machines.id, ids), eq(machines.userId, userId), isNotNull(machines.mergedIntoId)));
  if (!merged.length) return;
  const to = new Map(merged.map((m) => [m.id, m.target!]));
  for (const r of recs) {
    const target = typeof r.machineId === 'string' ? to.get(r.machineId) : undefined;
    if (target) r.machineId = target;
  }
}

async function pushEntity(
  tx: Tx,
  userId: string,
  entity: EntityName,
  records: unknown[],
  accepted: string[],
  rejected: SyncRejection[],
  conflicts: Row[],
  /** Called for every row actually written (not for no-op replays). */
  onWrite: (before: Row | undefined, after: Row) => void,
  /** The request's cursor was null: this device has never completed a sync. */
  firstSync = false,
) {
  const spec = SPECS[entity];
  const t = spec.table;
  const reject = (id: unknown, code: SyncRejectionCode, message: string) =>
    rejected.push({ entity, id: typeof id === 'string' ? id : '', code, message, retryable: code === 'missing_reference' });

  // 1. Validate every record (no DB access).
  type Rec = Record<string, unknown> & { id: string; deletedAt: string | null };
  const valid: Rec[] = [];
  for (const raw of records) {
    const rawId = (raw as { id?: unknown } | null)?.id;
    const parsed = spec.schema.safeParse(raw);
    if (!parsed.success) {
      const msg = formatIssues(parsed.error.issues)
        .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
        .join('; ');
      reject(rawId, 'validation_error', msg);
      continue;
    }
    const extra = spec.check?.(parsed.data) ?? [];
    if (extra.length) reject(parsed.data.id, 'validation_error', extra.join('; '));
    else valid.push(parsed.data);
  }
  if (!valid.length) return;
  if (entity === 'bags' || entity === 'shots') await resolveMergedMachines(tx, userId, valid);

  // 2. Batch-load existing rows and referenced parents (one query per table, not per record).
  //    Parents pushed earlier in this request are already written, so they are found here.
  const existing = new Map<string, Row>();
  const ids = [...new Set(valid.map((r) => r.id))];
  for (const row of await tx.select().from(t as typeof machines).where(inArray(t.id, ids)))
    existing.set(row.id, row as unknown as Row);
  const parents = new Map<Ref, Awaited<ReturnType<typeof loadParents>>>();
  for (const ref of spec.refs)
    parents.set(
      ref,
      await loadParents(
        tx,
        ref.table,
        valid.map((r) => r[ref.field]).filter((v): v is string => typeof v === 'string'),
      ),
    );

  // 3. Apply one by one, in array order (a repeated id: the later copy wins).
  for (const rec of valid) {
    const current = existing.get(rec.id);
    if (current && current.userId !== userId) {
      reject(rec.id, 'forbidden', 'This id belongs to another account');
      continue;
    }

    // Deletes win: a tombstone is final. Re-sending it is a no-op; a live version is refused
    // and the tombstone goes back in `changes` so the client converges.
    if (current?.deletedAt) {
      // A machine merged into another one: whatever the device sends for it is a no-op. Accept
      // it (nothing for the user to fix) and return the tombstone so the device re-points.
      if (current.mergedIntoId) {
        accepted.push(rec.id);
        conflicts.push(current);
      } else if (rec.deletedAt) accepted.push(rec.id);
      else {
        reject(rec.id, 'deleted', `This ${entity.slice(0, -1)} was deleted on the server; apply the tombstone in changes`);
        conflicts.push(current);
      }
      continue;
    }

    let missing: string | null = null;
    for (const ref of spec.refs) {
      const refId = rec[ref.field];
      if (refId == null) continue;
      if (parents.get(ref)!.get(refId as string)?.userId !== userId) {
        missing = `${ref.field} ${String(refId)} is not on the server yet (push ${ref.entity} first, then retry)`;
        break;
      }
    }
    if (missing) {
      // A tombstone for a record the server never saw has nothing to delete: accept it as a no-op.
      if (!current && rec.deletedAt) accepted.push(rec.id);
      else reject(rec.id, 'missing_reference', missing);
      continue;
    }

    const fields = { ...spec.toRow(rec), deletedAt: ts(rec.deletedAt) };
    // Idempotent replay: identical content leaves the row (and its seq/updatedAt) untouched.
    if (current && sameContent(current, fields)) {
      accepted.push(rec.id);
      continue;
    }

    // Last-write-wins by server-received time: whatever arrives last is stored.
    const now = new Date();
    if (entity === 'machines' && firstSync && !current && !rec.deletedAt) {
      const target = await findMergeTarget(tx, userId, fields);
      if (target) {
        Object.assign(fields, { deletedAt: now, mergedIntoId: target.id });
      }
    }
    const values = { ...fields, updatedAt: now, seq: nextSeq };
    const [row] = await tx
      .insert(t)
      .values({ ...values, id: rec.id, userId, createdAt: now } as never)
      .onConflictDoUpdate({ target: t.id, set: values as never, setWhere: eq(t.userId, userId) })
      .returning();
    if (!row) {
      reject(rec.id, 'forbidden', 'This id belongs to another account');
      continue;
    }
    existing.set(rec.id, row as unknown as Row);
    onWrite(current, row as unknown as Row);
    accepted.push(rec.id);
  }
}

async function pull(tx: Tx, userId: string, cursor: number) {
  const perTable = await Promise.all(
    ENTITY_NAMES.map(async (entity) => {
      const t = SPECS[entity].table;
      const rows = await tx
        .select()
        .from(t as typeof machines)
        .where(and(eq(t.userId, userId), gt(t.seq, cursor)))
        .orderBy(asc(t.seq))
        .limit(SYNC_PULL_LIMIT + 1);
      return rows.map((row) => ({ entity, row: row as { seq: number } }));
    }),
  );
  // Take the globally-smallest seqs so everything at or below the new cursor is included.
  const all = perTable.flat().sort((a, b) => a.row.seq - b.row.seq);
  const page = all.slice(0, SYNC_PULL_LIMIT);
  const hasMore = all.length > SYNC_PULL_LIMIT;
  const newCursor = page.length ? page[page.length - 1]!.row.seq : cursor;
  const changes = { machines: [], beans: [], bags: [], shots: [] } as Record<EntityName, unknown[]>;
  for (const { entity, row } of page) changes[entity].push(SPECS[entity].toDto(row));
  return { cursor: newCursor, hasMore, changes };
}

export const syncRoutes = new Hono<AppEnv>().post('/', async (c) => {
  const { db } = c.get('deps');
  const userId = c.get('userId');
  const req = await jsonBody(c, SyncEnvelope);
  const total = ENTITY_NAMES.reduce((n, e) => n + req.changes[e].length, 0);
  if (total > SYNC_MAX_PUSH)
    throw new HttpError(413, 'payload_too_large', `Push at most ${SYNC_MAX_PUSH} records per sync; split the batch`);

  const learnMachines = new Set<string>();
  const result = await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const accepted = { machines: [], beans: [], bags: [], shots: [] } as Record<EntityName, string[]>;
    const rejected: SyncRejection[] = [];
    const conflicts = { machines: [], beans: [], bags: [], shots: [] } as Record<EntityName, Row[]>;
    for (const entity of ENTITY_NAMES)
      await pushEntity(
        tx,
        userId,
        entity,
        req.changes[entity],
        accepted[entity],
        rejected,
        conflicts[entity],
        (before, after) => {
          if (entity !== 'shots') return;
          learnMachines.add(after.machineId as string);
          if (before) learnMachines.add(before.machineId as string);
        },
        req.cursor === null,
      );
    const pulled = await pull(tx, userId, req.cursor === null ? 0 : Number(req.cursor));
    // Server state of records refused as `deleted`, even if the cursor is already past them.
    for (const entity of ENTITY_NAMES) {
      const seen = new Set((pulled.changes[entity] as { id: string }[]).map((r) => r.id));
      for (const row of conflicts[entity])
        if (!seen.has(row.id)) {
          seen.add(row.id);
          pulled.changes[entity].push(SPECS[entity].toDto(row));
        }
    }
    return { accepted, rejected, ...pulled };
  });

  // Refresh the learnedParams cache of machines whose shots changed. Never fails the sync; the
  // updated machine rows reach clients on their next pull.
  if (learnMachines.size) await afterResponse(c.get('deps'), () => refreshLearnedParams(db, userId, learnMachines));

  const body = { ...result, cursor: String(result.cursor) } as SyncResponse;
  return c.json(body);
});

