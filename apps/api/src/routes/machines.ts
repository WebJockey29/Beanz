import { Hono } from 'hono';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { Id, MACHINE_DEFAULTS, MachineCreate, MachineUpdate, machineRangeIssues } from '@beanz/shared';
import type { AppEnv } from '../app';
import { HttpError, notFound } from '../errors';
import { lockUser } from '../db/lock';
import { machineDto } from '../db/mappers';
import { machines, nextSeq } from '../db/schema';
import { jsonBody, parseWith } from '../validate';

// Reference CRUD pattern for beans/bags/shots: validate at the boundary with the
// shared Zod schema, scope every query by userId, soft-delete, bump seq on write.

const idParam = (raw: string) => parseWith(Id, raw);

function assertRanges(m: Parameters<typeof machineRangeIssues>[0]) {
  const issues = machineRangeIssues(m);
  if (issues.length)
    throw new HttpError(400, 'validation_error', issues.join('; '), issues.map((message) => ({ path: '', message })));
}

export const machineRoutes = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { db } = c.get('deps');
    const rows = await db
      .select()
      .from(machines)
      .where(and(eq(machines.userId, c.get('userId')), isNull(machines.deletedAt)))
      .orderBy(asc(machines.createdAt), asc(machines.id));
    return c.json({ items: rows.map(machineDto) });
  })

  .get('/:id', async (c) => {
    const { db } = c.get('deps');
    const id = idParam(c.req.param('id'));
    const [row] = await db
      .select()
      .from(machines)
      .where(and(eq(machines.id, id), eq(machines.userId, c.get('userId')), isNull(machines.deletedAt)));
    if (!row) throw notFound('Machine');
    return c.json(machineDto(row));
  })

  .post('/', async (c) => {
    const { db } = c.get('deps');
    const input = await jsonBody(c, MachineCreate);
    const userId = c.get('userId');
    const id = input.id ?? crypto.randomUUID();
    const row = await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const [existing] = await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, id));
      if (existing) throw new HttpError(409, 'already_exists', 'A record with this id already exists');
      const now = new Date();
      const [inserted] = await tx
        .insert(machines)
        .values({ ...MACHINE_DEFAULTS, ...input, id, userId, createdAt: now, updatedAt: now })
        .returning();
      return inserted!;
    });
    return c.json(machineDto(row), 201);
  })

  .patch('/:id', async (c) => {
    const { db } = c.get('deps');
    const id = idParam(c.req.param('id'));
    const patch = await jsonBody(c, MachineUpdate);
    const userId = c.get('userId');
    const row = await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const where = and(eq(machines.id, id), eq(machines.userId, userId), isNull(machines.deletedAt));
      const [current] = await tx.select().from(machines).where(where);
      if (!current) throw notFound('Machine');
      assertRanges({ ...current, ...patch });
      const [updated] = await tx
        .update(machines)
        .set({ ...patch, updatedAt: new Date(), seq: nextSeq })
        .where(where)
        .returning();
      return updated!;
    });
    return c.json(machineDto(row));
  })

  .delete('/:id', async (c) => {
    const { db } = c.get('deps');
    const id = idParam(c.req.param('id'));
    const userId = c.get('userId');
    await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const now = new Date();
      const deleted = await tx
        .update(machines)
        .set({ deletedAt: now, updatedAt: now, seq: nextSeq })
        .where(and(eq(machines.id, id), eq(machines.userId, userId), isNull(machines.deletedAt)))
        .returning({ id: machines.id });
      if (!deleted.length) throw notFound('Machine');
    });
    return c.body(null, 204);
  });
