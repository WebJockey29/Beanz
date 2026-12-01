import { and, eq, inArray } from 'drizzle-orm';
import type { EntityName } from '@beanz/shared';
import type { Db } from './client';
import { bags, beans, machines } from './schema';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type ParentTable = typeof machines | typeof beans | typeof bags;

/** A foreign key that must point at a record of the same user. */
export interface Ref {
  field: string;
  table: ParentTable;
  entity: EntityName;
}

export const BAG_REFS: Ref[] = [
  { field: 'beanId', table: beans, entity: 'beans' },
  { field: 'machineId', table: machines, entity: 'machines' },
];

export const SHOT_REFS: Ref[] = [
  { field: 'bagId', table: bags, entity: 'bags' },
  { field: 'machineId', table: machines, entity: 'machines' },
];

/** id → { userId, deleted } for the given ids of one parent table (one query). */
export async function loadParents(tx: Tx | Db, table: ParentTable, ids: string[]) {
  const map = new Map<string, { userId: string; deleted: boolean }>();
  const unique = [...new Set(ids)];
  if (!unique.length) return map;
  const rows = await tx
    .select({ id: table.id, userId: table.userId, deletedAt: table.deletedAt })
    .from(table as typeof machines)
    .where(inArray(table.id, unique));
  for (const r of rows) map.set(r.id, { userId: r.userId, deleted: r.deletedAt !== null });
  return map;
}

/**
 * REST rule: every set reference must be a *live* record of this user.
 * Returns `{ path, message }` issues (empty = ok). Other users' records look missing.
 */
export async function refIssues(tx: Tx | Db, userId: string, record: Record<string, unknown>, refs: Ref[]) {
  const issues: { path: string; message: string }[] = [];
  for (const ref of refs) {
    const id = record[ref.field];
    if (typeof id !== 'string') continue;
    const [row] = await tx
      .select({ deletedAt: ref.table.deletedAt })
      .from(ref.table as typeof machines)
      .where(and(eq(ref.table.id, id), eq(ref.table.userId, userId)))
      .limit(1);
    if (!row) issues.push({ path: ref.field, message: `${ref.field} ${id} does not exist` });
    else if (row.deletedAt) issues.push({ path: ref.field, message: `${ref.field} ${id} has been deleted` });
  }
  return issues;
}
