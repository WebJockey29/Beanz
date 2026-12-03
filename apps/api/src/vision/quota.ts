import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { scanUsage } from '../db/schema';

/** Today's date (UTC) as YYYY-MM-DD: the quota day and the `{today}` in the extraction prompt. */
export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Atomically counts one scan for the user today and returns the new count. One upsert, so
 * concurrent scans on different Worker isolates can't both slip under the cap.
 */
export async function takeScan(db: Db, userId: string, day: string): Promise<number> {
  const [row] = await db
    .insert(scanUsage)
    .values({ userId, day, count: 1 })
    .onConflictDoUpdate({ target: [scanUsage.userId, scanUsage.day], set: { count: sql`${scanUsage.count} + 1` } })
    .returning({ count: scanUsage.count });
  return row!.count;
}

/** Gives a scan back (the vision call never reached the model, e.g. a bad key). */
export async function refundScan(db: Db, userId: string, day: string): Promise<void> {
  await db
    .update(scanUsage)
    .set({ count: sql`greatest(${scanUsage.count} - 1, 0)` })
    .where(sql`${scanUsage.userId} = ${userId} and ${scanUsage.day} = ${day}`);
}
