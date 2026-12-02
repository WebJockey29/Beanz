import type { Bag, Bean, Machine, Shot } from '@beanz/shared';
import { learnMachine, predict, type BeanFeatures, type PastBag, type Prediction } from '@beanz/model';

/**
 * Glue between the local store and @beanz/model (docs/MODEL.md §3.6). No model logic here:
 * this only picks the inputs: this bag's shots, past bags on the machine (oldest first) and
 * the bean's features.
 */
export type BrewData = { bags: Bag[]; beans: Bean[]; shots: Shot[] };

const byPulled = (a: Shot, b: Shot) => a.pulledAt.localeCompare(b.pulledAt);

export function beanFeatures(bean: Bean | null | undefined, bag?: Bag | null): BeanFeatures | null {
  if (!bean) return null;
  return {
    roastLevel: bean.roastLevel,
    process: bean.process,
    altitudeM: bean.altitudeM,
    roastDate: bean.roastDate,
    isDecaf: bean.isDecaf ?? undefined,
    frozen: bag?.frozen ?? undefined,
  };
}

export function shotsOfBag(data: BrewData, bagId: string): Shot[] {
  return data.shots.filter((s) => s.bagId === bagId && !s.deletedAt).sort(byPulled);
}

/** Every other bag used on this machine that has shots, oldest first. */
export function pastBags(data: BrewData, machineId: string, exceptBagId?: string | null): PastBag[] {
  return data.bags
    .filter((b) => b.machineId === machineId && b.id !== exceptBagId && !b.deletedAt)
    .sort((a, b) => (a.openedAt ?? a.createdAt).localeCompare(b.openedAt ?? b.createdAt))
    .map((b) => {
      const shots = shotsOfBag(data, b.id);
      return {
        shots,
        bean: beanFeatures(data.beans.find((x) => x.id === b.beanId), b),
        secondaryValue: shots[0]?.secondarySetting ?? null,
      };
    })
    .filter((b) => b.shots.length > 0);
}

export function recommend(machine: Machine, data: BrewData, bag: Bag | null, bean: Bean | null, asOf = new Date().toISOString()): Prediction {
  const bagShots = bag ? shotsOfBag(data, bag.id) : [];
  return predict(machine, bagShots, pastBags(data, machine.id, bag?.id), beanFeatures(bean, bag), { asOf });
}

/** Refreshed `Machine.learnedParams` after a shot (cache for other devices; MODEL.md §3.7). */
export function relearn(machine: Machine, data: BrewData): Record<string, unknown> {
  return learnMachine(machine, pastBags(data, machine.id)) as unknown as Record<string, unknown>;
}
