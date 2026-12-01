import { sql } from 'drizzle-orm';
import type { Db } from './client';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Serialises all writes (and sync pulls) for one user inside a transaction.
 * This guarantees `seq` values become visible in order per user, so a pull
 * cursor can never skip a row committed late by a concurrent request.
 */
export async function lockUser(tx: Tx | Db, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
}
