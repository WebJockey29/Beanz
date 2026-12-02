import { Hono } from 'hono';
import { and, desc, eq, isNull, lt, or, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import { Id, LIST_LIMIT_MAX } from '@beanz/shared';
import type { AppEnv } from '../app';
import { afterResponse } from '../background';
import type { Db } from '../db/client';
import { lockUser } from '../db/lock';
import { refIssues, type Ref } from '../db/refs';
import { bags, beans, nextSeq, shots } from '../db/schema';
import { HttpError, notFound } from '../errors';
import { jsonBody, parseWith } from '../validate';

// REST CRUD for beans, bags and shots. Same rules as routes/machines.ts (the
// reference pattern): Zod at the boundary, userId on every query, client ids
// allowed (409 on reuse), soft delete, every write bumps `seq` under the user lock.

type Table = typeof beans | typeof bags | typeof shots;

export interface ResourceSpec {
  /** "Bean", "Bag", "Shot" for messages. */
  label: string;
  table: Table;
  create: z.ZodType<Record<string, unknown> & { id?: string }>;
  update: z.ZodType<Record<string, unknown>>;
  listQuery: z.ZodType<Record<string, unknown> & { limit: number; cursor?: string }>;
  /** Query param → column equality filters (e.g. `bagId` → shots.bagId). */
  filters: Record<string, PgColumn>;
  /** List order (newest first); ties broken by id. Must be a NOT NULL timestamp column. */
  sortColumn: PgColumn;
  sortKey: string;
  refs: Ref[];
  /** Defaults applied on create (server-side). */
  defaults: () => Record<string, unknown>;
  /** API fields → column values (ISO strings → Date for timestamp columns). */
  toRow: (fields: Record<string, unknown>) => Record<string, unknown>;
  toDto: (row: any) => unknown;
  /**
   * Runs after a create/update/delete has committed, with the row before (undefined on create)
   * and after the write. Must not throw (it would turn a committed write into an error response).
   */
  afterWrite?: (db: Db, userId: string, before: Record<string, unknown> | undefined, after: Record<string, unknown>) => Promise<void>;
}

const idParam = (raw: string) => parseWith(Id, raw);

/** Converts the named ISO-string fields to Date, leaving everything else as is. */
export const datesToRow =
  (...keys: string[]) =>
  (fields: Record<string, unknown>) => {
    const out = { ...fields };
    for (const k of keys) if (typeof out[k] === 'string') out[k] = new Date(out[k] as string);
    return out;
  };

// Keyset page cursor: base64url("<sort ISO>|<id>"). Opaque to clients.
function encodeCursor(sort: Date, id: string) {
  return Buffer.from(`${sort.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { sort: Date; id: string } {
  const bad = () => new HttpError(400, 'validation_error', 'cursor: not a nextCursor value from a previous page');
  const [iso, id, ...rest] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  const sort = new Date(iso ?? '');
  if (rest.length || !id || Number.isNaN(sort.getTime()) || !Id.safeParse(id).success) throw bad();
  return { sort, id };
}

async function assertRefs(tx: Parameters<typeof refIssues>[0], userId: string, rec: Record<string, unknown>, refs: Ref[]) {
  const issues = await refIssues(tx, userId, rec, refs);
  if (issues.length)
    throw new HttpError(400, 'validation_error', issues.map((i) => `${i.path}: ${i.message}`).join('; '), issues);
}

export function resourceRoutes(spec: ResourceSpec) {
  const t = spec.table;
  const scoped = (userId: string, ...extra: (SQL | undefined)[]) =>
    and(eq(t.userId, userId), isNull(t.deletedAt), ...extra);

  return new Hono<AppEnv>()
    .get('/', async (c) => {
      const { db } = c.get('deps');
      const q = parseWith(spec.listQuery, c.req.query());
      const limit = Math.min(q.limit, LIST_LIMIT_MAX);
      const conds: SQL[] = [];
      for (const [param, column] of Object.entries(spec.filters)) {
        const v = q[param];
        if (typeof v === 'string') conds.push(eq(column, v));
      }
      if (q.cursor) {
        const cur = decodeCursor(q.cursor);
        conds.push(or(lt(spec.sortColumn, cur.sort), and(eq(spec.sortColumn, cur.sort), lt(t.id, cur.id)))!);
      }
      const rows = await db
        .select()
        .from(t as typeof beans)
        .where(scoped(c.get('userId'), ...conds))
        .orderBy(desc(spec.sortColumn), desc(t.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1] as Record<string, any> | undefined;
      const nextCursor = rows.length > limit && last ? encodeCursor(last[spec.sortKey] as Date, last.id) : null;
      return c.json({ items: page.map(spec.toDto), nextCursor });
    })

    .get('/:id', async (c) => {
      const { db } = c.get('deps');
      const id = idParam(c.req.param('id'));
      const [row] = await db
        .select()
        .from(t as typeof beans)
        .where(scoped(c.get('userId'), eq(t.id, id)));
      if (!row) throw notFound(spec.label);
      return c.json(spec.toDto(row));
    })

    .post('/', async (c) => {
      const { db } = c.get('deps');
      const input = await jsonBody(c, spec.create);
      const userId = c.get('userId');
      const id = input.id ?? crypto.randomUUID();
      const row = await db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [existing] = await tx
          .select({ id: t.id })
          .from(t as typeof beans)
          .where(eq(t.id, id));
        if (existing) throw new HttpError(409, 'already_exists', 'A record with this id already exists');
        const fields = { ...spec.defaults(), ...input };
        await assertRefs(tx, userId, fields, spec.refs);
        const now = new Date();
        const [inserted] = await tx
          .insert(t)
          .values({ ...spec.toRow(fields), id, userId, createdAt: now, updatedAt: now } as never)
          .returning();
        return inserted!;
      });
      if (spec.afterWrite) await afterResponse(c.get('deps'), () => spec.afterWrite!(db, userId, undefined, row));
      return c.json(spec.toDto(row), 201);
    })

    .patch('/:id', async (c) => {
      const { db } = c.get('deps');
      const id = idParam(c.req.param('id'));
      const patch = await jsonBody(c, spec.update);
      const userId = c.get('userId');
      const [before, row] = await db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const where = scoped(userId, eq(t.id, id));
        const [current] = await tx
          .select()
          .from(t as typeof beans)
          .where(where);
        if (!current) throw notFound(spec.label);
        // Only references being changed are re-checked.
        await assertRefs(tx, userId, patch, spec.refs);
        const [updated] = await tx
          .update(t)
          .set({ ...spec.toRow(patch), updatedAt: new Date(), seq: nextSeq } as never)
          .where(where)
          .returning();
        return [current, updated!] as const;
      });
      if (spec.afterWrite) await afterResponse(c.get('deps'), () => spec.afterWrite!(db, userId, before, row));
      return c.json(spec.toDto(row));
    })

    .delete('/:id', async (c) => {
      const { db } = c.get('deps');
      const id = idParam(c.req.param('id'));
      const userId = c.get('userId');
      const deleted = await db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const now = new Date();
        const [row] = await tx
          .update(t)
          .set({ deletedAt: now, updatedAt: now, seq: nextSeq } as never)
          .where(scoped(userId, eq(t.id, id)))
          .returning();
        if (!row) throw notFound(spec.label);
        return row;
      });
      if (spec.afterWrite) await afterResponse(c.get('deps'), () => spec.afterWrite!(db, userId, deleted, deleted));
      return c.body(null, 204);
    });
}
