import {
  BagCreate,
  BagListQuery,
  BagUpdate,
  BeanCreate,
  BeanListQuery,
  BeanUpdate,
  ShotCreate,
  ShotListQuery,
  ShotUpdate,
} from '@beanz/shared';
import { bagDto, beanDto, shotDto } from '../db/mappers';
import { BAG_REFS, SHOT_REFS } from '../db/refs';
import { bags, beans, shots } from '../db/schema';
import { refreshLearnedParams } from '../db/learned';
import { datesToRow, resourceRoutes } from './resource';

const identity = (f: Record<string, unknown>) => f;

/** /api/beans: newest first by createdAt. */
export const beanRoutes = resourceRoutes({
  label: 'Bean',
  table: beans,
  create: BeanCreate,
  update: BeanUpdate,
  listQuery: BeanListQuery,
  filters: {},
  sortColumn: beans.createdAt,
  sortKey: 'createdAt',
  refs: [],
  defaults: () => ({
    roaster: null,
    origin: null,
    region: null,
    altitudeM: null,
    variety: null,
    process: null,
    roastLevel: null,
    roastDate: null,
    tastingNotes: [],
    source: 'manual',
    scanImageRef: null,
    extractionConfidence: null,
    isDecaf: false,
    producer: null,
    altitudeRangeM: null,
    species: null,
    robustaPct: null,
    roastDegree: null,
    roastDegreeScale: null,
    roastLevelBasis: null,
    bestBeforeDate: null,
    isBlend: null,
    intendedUse: null,
    netWeightG: null,
  }),
  toRow: identity,
  toDto: beanDto,
});

/** /api/bags?beanId&machineId: newest first by createdAt. Creating a bag opens it now unless `openedAt` is given. */
export const bagRoutes = resourceRoutes({
  label: 'Bag',
  table: bags,
  create: BagCreate,
  update: BagUpdate,
  listQuery: BagListQuery,
  filters: { beanId: bags.beanId, machineId: bags.machineId },
  sortColumn: bags.createdAt,
  sortKey: 'createdAt',
  refs: BAG_REFS,
  defaults: () => ({ machineId: null, openedAt: new Date().toISOString(), finishedAt: null, frozen: false }),
  toRow: datesToRow('openedAt', 'finishedAt'),
  toDto: bagDto,
});

/** /api/shots?bagId&machineId: newest first by pulledAt. */
export const shotRoutes = resourceRoutes({
  label: 'Shot',
  table: shots,
  create: ShotCreate,
  update: ShotUpdate,
  listQuery: ShotListQuery,
  filters: { bagId: shots.bagId, machineId: shots.machineId },
  sortColumn: shots.pulledAt,
  sortKey: 'pulledAt',
  refs: SHOT_REFS,
  defaults: () => ({
    yieldG: null,
    timeS: null,
    feedbackTags: [],
    rating: null,
    notes: null,
    predictedSetting: null,
    predictedTime: null,
    pulledAt: new Date().toISOString(),
    secondarySetting: null,
  }),
  toRow: datesToRow('pulledAt'),
  toDto: shotDto,
  // Keep machines.learnedParams (a cache of learnMachine over the machine's shots) current.
  afterWrite: (db, userId, before, after) =>
    refreshLearnedParams(db, userId, [before?.machineId as string | undefined, after.machineId as string]),
});
