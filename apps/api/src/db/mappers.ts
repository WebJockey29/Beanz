import type {
  Bag,
  Bean,
  BeanSource,
  IntendedUse,
  Machine,
  Process,
  RoastDegreeScale,
  RoastLevel,
  RoastLevelBasis,
  Shot,
  Species,
} from '@beanz/shared';
import type { bags, beans, machines, shots } from './schema';

type MachineRow = typeof machines.$inferSelect;
type BeanRow = typeof beans.$inferSelect;
type BagRow = typeof bags.$inferSelect;
type ShotRow = typeof shots.$inferSelect;

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

const meta = (r: { id: string; createdAt: Date; updatedAt: Date; deletedAt: Date | null }) => ({
  id: r.id,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
  deletedAt: isoOrNull(r.deletedAt),
});

export const machineDto = (r: MachineRow): Machine => ({
  ...meta(r),
  name: r.name,
  brand: r.brand,
  model: r.model,
  scaleMin: r.scaleMin,
  scaleMax: r.scaleMax,
  step: r.step,
  stepped: r.stepped,
  scaleLabels: r.scaleLabels ?? null,
  secondaryAdjustment: r.secondaryAdjustment ?? null,
  defaultDose: r.defaultDose,
  defaultRatio: r.defaultRatio,
  targetTimeMin: r.targetTimeMin,
  targetTimeMax: r.targetTimeMax,
  learnedParams: r.learnedParams ?? null,
  presetId: r.presetId ?? null,
  mergedIntoId: r.mergedIntoId ?? null,
});

export const beanDto = (r: BeanRow): Bean => ({
  ...meta(r),
  roaster: r.roaster,
  name: r.name,
  origin: r.origin,
  region: r.region,
  altitudeM: r.altitudeM,
  variety: r.variety,
  process: r.process as Process | null,
  roastLevel: r.roastLevel as RoastLevel | null,
  roastDate: r.roastDate,
  tastingNotes: r.tastingNotes,
  source: r.source as BeanSource,
  scanImageRef: r.scanImageRef,
  extractionConfidence: r.extractionConfidence ?? null,
  isDecaf: r.isDecaf,
  producer: r.producer,
  altitudeRangeM: r.altitudeRangeM ?? null,
  species: r.species as Species | null,
  robustaPct: r.robustaPct,
  roastDegree: r.roastDegree,
  roastDegreeScale: r.roastDegreeScale as RoastDegreeScale | null,
  roastLevelBasis: r.roastLevelBasis as RoastLevelBasis | null,
  bestBeforeDate: r.bestBeforeDate,
  isBlend: r.isBlend,
  intendedUse: r.intendedUse as IntendedUse | null,
  netWeightG: r.netWeightG,
});

export const bagDto = (r: BagRow): Bag => ({
  ...meta(r),
  beanId: r.beanId,
  machineId: r.machineId,
  openedAt: isoOrNull(r.openedAt),
  finishedAt: isoOrNull(r.finishedAt),
  frozen: r.frozen,
});

export const shotDto = (r: ShotRow): Shot => ({
  ...meta(r),
  bagId: r.bagId,
  machineId: r.machineId,
  grindSetting: r.grindSetting,
  doseG: r.doseG,
  yieldG: r.yieldG,
  timeS: r.timeS,
  feedbackTags: r.feedbackTags,
  rating: r.rating,
  notes: r.notes,
  predictedSetting: r.predictedSetting,
  predictedTime: r.predictedTime,
  pulledAt: iso(r.pulledAt),
  secondarySetting: r.secondarySetting,
});
