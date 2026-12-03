import { BARISTA_EXPRESS_PRESET, machineFromPreset, type BagPush, type BeanPush, type MachinePush, type ShotPush } from '@beanz/shared';

/** Full push records, as an offline client would hold them in IndexedDB. */
export const machinePush = (over: Partial<MachinePush> = {}): MachinePush => ({
  ...machineFromPreset(BARISTA_EXPRESS_PRESET),
  // Tests share one DB per file, so identical preset machines pushed with `cursor: null` would be
  // merged as duplicates (machine-merge.test.ts). Opt in with `{ presetId: BARISTA_EXPRESS_PRESET.id }`.
  presetId: null,
  id: crypto.randomUUID(),
  deletedAt: null,
  ...over,
});

export const beanPush = (over: Partial<BeanPush> = {}): BeanPush => ({
  id: crypto.randomUUID(),
  roaster: null,
  name: 'Brazil Cerrado',
  origin: 'Brazil',
  region: null,
  altitudeM: null,
  variety: null,
  process: 'natural',
  roastLevel: 'medium',
  roastDate: null,
  tastingNotes: [],
  source: 'manual',
  scanImageRef: null,
  extractionConfidence: null,
  deletedAt: null,
  ...over,
});

export const bagPush = (beanId: string, machineId: string | null, over: Partial<BagPush> = {}): BagPush => ({
  id: crypto.randomUUID(),
  beanId,
  machineId,
  openedAt: '2026-11-20T08:00:00.000Z',
  finishedAt: null,
  deletedAt: null,
  ...over,
});

export const shotPush = (bagId: string, machineId: string, over: Partial<ShotPush> = {}): ShotPush => ({
  id: crypto.randomUUID(),
  bagId,
  machineId,
  grindSetting: 5,
  doseG: 18,
  yieldG: 36,
  timeS: 28,
  feedbackTags: [],
  rating: null,
  notes: null,
  predictedSetting: null,
  predictedTime: null,
  pulledAt: '2026-11-20T08:05:00.000Z',
  deletedAt: null,
  ...over,
});
