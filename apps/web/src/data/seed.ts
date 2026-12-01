import { activeMachineId, bags, beans, currentBagId, machines, shots } from '../mock/data';
import { setMeta, type Db } from './db';

/**
 * `?seed=demo`: fill an EMPTY local store with the Phase 0 fixture data (two machines, three
 * beans, two bags, eight shots) for design review and e2e. Records go straight into the stores,
 * not the outbox, and network sync is switched off for this device (`meta.demo`), so fixture
 * ids never reach the shared server. New writes still queue in the outbox (the badge counts them).
 */
export async function seedDemo(db: Db): Promise<boolean> {
  if ((await db.count('machines')) > 0) return false;
  const tx = db.transaction(['machines', 'beans', 'bags', 'shots', 'meta'], 'readwrite');
  for (const m of machines) void tx.objectStore('machines').put(m);
  for (const b of beans) void tx.objectStore('beans').put(b);
  for (const b of bags) void tx.objectStore('bags').put(b);
  for (const s of shots) void tx.objectStore('shots').put(s);
  await tx.done;
  await setMeta(db, 'demo', true);
  await setMeta(db, 'activeMachineId', activeMachineId);
  await setMeta(db, 'currentBags', { [activeMachineId]: currentBagId });
  return true;
}
