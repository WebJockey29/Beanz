import { Hono } from 'hono';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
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
  type SyncResponse,
  machineRangeIssues,
} from '@beanz/shared';
import type { AppEnv } from '../app';
import type { Db } from '../db/client';
import { lockUser } from '../db/lock';
import { bagDto, beanDto, machineDto, shotDto } from '../db/mappers';
import { bags, beans, machines, nextSeq, shots } from '../db/schema';
import { HttpError } from '../errors';
import { formatIssues, jsonBody } from '../validate';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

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

type Ref = { field: string; table: PgTable & { id: any; userId: any }; entity: EntityName };

interface EntitySpec {
  table: typeof machines | typeof beans | typeof bags | typeof shots;
  schema: z.ZodType<Record<string, unknown> & { id: string; deletedAt: string | null }>;
  /** Extra cross-field rules beyond the Zod schema. */
  check?: (rec: any) => string[];
  /** Foreign keys that must point at the same user's records. */
  refs: Ref[];
  /** Push record → column values (excluding id/user/meta). */
  toRow: (rec: any) => Record<string, unknown>;
  toDto: (row: any) => unknown;
}

const ts = (v: string | null | undefined) => (v ? new Date(v) : null);

// Order matters: parents before children so a single push can create a whole tree.
const SPECS: Record<EntityName, EntitySpec> = {
  machines: {
    table: machines,
    schema: MachinePush as never,
    check: machineRangeIssues,
    refs: [],
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, ...fields }) => fields,
    toDto: machineDto,
  },
  beans: {
    table: beans,
    schema: BeanPush as never,
    refs: [],
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, ...fields }) => fields,
    toDto: beanDto,
  },
  bags: {
    table: bags,
    schema: BagPush as never,
    refs: [
      { field: 'beanId', table: beans, entity: 'beans' },
      { field: 'machineId', table: machines, entity: 'machines' },
    ],
    toRow: (r) => ({ beanId: r.beanId, machineId: r.machineId, openedAt: ts(r.openedAt), finishedAt: ts(r.finishedAt) }),
    toDto: bagDto,
  },
  shots: {
    table: shots,
    schema: ShotPush as never,
    refs: [
      { field: 'bagId', table: bags, entity: 'bags' },
      { field: 'machineId', table: machines, entity: 'machines' },
    ],
    toRow: ({ id: _i, deletedAt: _d, updatedAt: _u, pulledAt, ...fields }) => ({ ...fields, pulledAt: ts(pulledAt) }),
    toDto: shotDto,
  },
};

async function ownerOf(tx: Tx, table: EntitySpec['table'] | Ref['table'], id: string): Promise<string | null> {
  const [row] = await tx.select({ userId: table.userId }).from(table as typeof machines).where(eq(table.id, id));
  return (row?.userId as string | undefined) ?? null;
}

async function pushEntity(
  tx: Tx,
  userId: string,
  entity: EntityName,
  records: unknown[],
  accepted: string[],
  rejected: SyncRejection[],
) {
  const spec = SPECS[entity];
  const reject = (id: unknown, code: string, message: string) =>
    rejected.push({ entity, id: typeof id === 'string' ? id : '', code, message });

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
    const rec = parsed.data;
    const extra = spec.check?.(rec) ?? [];
    if (extra.length) {
      reject(rec.id, 'validation_error', extra.join('; '));
      continue;
    }
    const owner = await ownerOf(tx, spec.table, rec.id);
    if (owner && owner !== userId) {
      reject(rec.id, 'forbidden', 'This id belongs to another account');
      continue;
    }
    let missing: string | null = null;
    for (const ref of spec.refs) {
      const refId = rec[ref.field];
      if (refId == null) continue;
      if ((await ownerOf(tx, ref.table, refId as string)) !== userId) {
        missing = `${ref.field} ${String(refId)} does not exist (push ${ref.entity} first)`;
        break;
      }
    }
    if (missing) {
      reject(rec.id, 'missing_reference', missing);
      continue;
    }

    // Last-write-wins by server-received time: whatever arrives last is stored.
    const now = new Date();
    const values = { ...spec.toRow(rec), deletedAt: ts(rec.deletedAt), updatedAt: now, seq: nextSeq };
    await tx
      .insert(spec.table)
      .values({ ...values, id: rec.id, userId, createdAt: now } as never)
      .onConflictDoUpdate({ target: spec.table.id, set: values as never });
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

  const result = await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const accepted = { machines: [], beans: [], bags: [], shots: [] } as Record<EntityName, string[]>;
    const rejected: SyncRejection[] = [];
    for (const entity of ENTITY_NAMES)
      await pushEntity(tx, userId, entity, req.changes[entity], accepted[entity], rejected);
    const pulled = await pull(tx, userId, req.cursor === null ? 0 : Number(req.cursor));
    return { accepted, rejected, ...pulled };
  });

  const body = { ...result, cursor: String(result.cursor) } as SyncResponse;
  return c.json(body);
});

