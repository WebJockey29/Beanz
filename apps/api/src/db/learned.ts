import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { learnMachine, type PastBag } from '@beanz/model';
import type { Db } from './client';
import { lockUser } from './lock';
import { bagDto, beanDto, machineDto, shotDto } from './mappers';
import { bags, beans, machines, nextSeq, shots } from './schema';
import { stableJson } from './stable-json';

/**
 * `machines.learned_params` is a cache of `learnMachine(machine, pastBags)` from @beanz/model
 * (docs/MODEL.md §3.7). It is recomputed from the machine's live shots after every shot write
 * (REST or sync) and can always be rebuilt from them.
 *
 * Runs in its own transaction *after* the triggering write has committed, under the user lock,
 * so concurrent writes serialise and the last recompute sees the latest shots. Errors are
 * logged and swallowed: the cache must never fail the request that triggered it.
 */
export async function refreshLearnedParams(db: Db, userId: string, machineIds: Iterable<string | null | undefined>) {
  const ids = [...new Set([...machineIds].filter((id): id is string => typeof id === 'string'))];
  for (const machineId of ids) {
    try {
      await db.transaction(async (tx) => {
        await lockUser(tx, userId);
        const [machine] = await tx
          .select()
          .from(machines)
          .where(and(eq(machines.id, machineId), eq(machines.userId, userId), isNull(machines.deletedAt)));
        if (!machine) return;

        const shotRows = await tx
          .select()
          .from(shots)
          .where(and(eq(shots.userId, userId), eq(shots.machineId, machineId), isNull(shots.deletedAt)))
          .orderBy(asc(shots.pulledAt), asc(shots.id));

        // Group by bag, bags ordered by their first shot (oldest first, as learnMachine expects).
        const byBag = new Map<string, (typeof shotRows)[number][]>();
        for (const s of shotRows) {
          const list = byBag.get(s.bagId);
          if (list) list.push(s);
          else byBag.set(s.bagId, [s]);
        }
        const bagRows = byBag.size
          ? await tx.select().from(bags).where(inArray(bags.id, [...byBag.keys()]))
          : [];
        const bagById = new Map(bagRows.map((b) => [b.id, b]));
        const beanIds = [...new Set(bagRows.map((b) => b.beanId))];
        const beanRows = beanIds.length ? await tx.select().from(beans).where(inArray(beans.id, beanIds)) : [];
        const beanById = new Map(beanRows.map((b) => [b.id, b]));

        const pastBags: PastBag[] = [];
        for (const [bagId, rows] of byBag) {
          const bag = bagById.get(bagId);
          // Shots of a deleted bag are not evidence any more.
          if (!bag || bag.deletedAt) continue;
          const bean = beanById.get(bag.beanId);
          const b = bean ? beanDto(bean) : null;
          const secondaryValue = rows.find((r) => r.secondarySetting !== null)?.secondarySetting ?? null;
          pastBags.push({
            shots: rows.map(shotDto),
            bean: b && {
              roastLevel: b.roastLevel,
              process: b.process,
              altitudeM: b.altitudeM,
              roastDate: b.roastDate,
              isDecaf: b.isDecaf,
              frozen: bagDto(bag).frozen,
            },
            secondaryValue,
          });
        }

        const m = machineDto(machine);
        const learned = pastBags.length
          ? (learnMachine(m, pastBags) as unknown as Record<string, unknown>)
          : null;
        // Unchanged: leave the row (and its seq) alone so sync doesn't re-send it.
        if (stableJson(learned) === stableJson(machine.learnedParams ?? null)) return;
        await tx
          .update(machines)
          .set({ learnedParams: learned, updatedAt: new Date(), seq: nextSeq })
          .where(eq(machines.id, machineId));
      });
    } catch (err) {
      console.error(
        `[api] learnedParams refresh for machine ${machineId} failed:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
