/**
 * Phase 0 mock data. Shapes come from @beanz/shared so the screens are already typed
 * against the real contract; Phase 1/2 replaces this module with IndexedDB + sync.
 */
import type { Bag, Bean, Machine, MachineFields, PredictionResult, ScanResponse, Shot } from '@beanz/shared';

const meta = (id: string, createdAt: string) => ({
  id,
  createdAt,
  updatedAt: createdAt,
  deletedAt: null,
});

export const MACHINE_IDS = {
  express: '6f1c2a40-0000-4000-8000-000000000001',
  niche: '6f1c2a40-0000-4000-8000-000000000002',
} as const;

export const machines: Machine[] = [
  {
    ...meta(MACHINE_IDS.express, '2026-10-02T08:00:00.000Z'),
    name: 'Barista Express',
    brand: 'Sage',
    model: 'BES875',
    scaleMin: 1,
    scaleMax: 16,
    step: 1,
    stepped: true,
    scaleLabels: null,
    secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 },
    defaultDose: 18,
    defaultRatio: 2,
    targetTimeMin: 25,
    targetTimeMax: 30,
    learnedParams: null,
  },
  {
    ...meta(MACHINE_IDS.niche, '2026-11-05T08:00:00.000Z'),
    name: 'Niche Zero',
    brand: 'Niche',
    model: 'Zero',
    scaleMin: 0,
    scaleMax: 50,
    step: 0.5,
    stepped: false,
    scaleLabels: null,
    secondaryAdjustment: null,
    defaultDose: 18,
    defaultRatio: 2.2,
    targetTimeMin: 27,
    targetTimeMax: 32,
    learnedParams: null,
  },
];

export const activeMachineId = MACHINE_IDS.express;

export const beans: Bean[] = [
  {
    ...meta('b0000000-0000-4000-8000-000000000001', '2026-11-22T07:30:00.000Z'),
    name: 'Yirgacheffe Konga',
    roaster: 'Northside Roasters',
    origin: 'Ethiopia',
    region: 'Yirgacheffe',
    altitudeM: 1950,
    variety: 'Heirloom',
    process: 'washed',
    roastLevel: 'light',
    roastDate: '2026-11-20',
    tastingNotes: ['jasmine', 'bergamot', 'peach'],
    source: 'scan',
    scanImageRef: null,
    extractionConfidence: null,
  },
  {
    ...meta('b0000000-0000-4000-8000-000000000002', '2026-11-01T07:30:00.000Z'),
    name: 'Cerrado Mineiro',
    roaster: 'Harbour Coffee',
    origin: 'Brazil',
    region: 'Cerrado',
    altitudeM: 1100,
    variety: 'Yellow Bourbon',
    process: 'natural',
    roastLevel: 'medium',
    roastDate: '2026-10-28',
    tastingNotes: ['chocolate', 'hazelnut'],
    source: 'manual',
    scanImageRef: null,
    extractionConfidence: null,
  },
  {
    ...meta('b0000000-0000-4000-8000-000000000003', '2026-10-10T07:30:00.000Z'),
    name: 'Huila Decaf',
    roaster: 'Northside Roasters',
    origin: 'Colombia',
    region: 'Huila',
    altitudeM: 1700,
    variety: 'Caturra',
    process: 'other',
    roastLevel: 'medium_dark',
    roastDate: '2026-10-05',
    tastingNotes: ['caramel', 'red apple'],
    source: 'import',
    scanImageRef: null,
    extractionConfidence: null,
  },
];

export const bags: Bag[] = [
  {
    ...meta('a0000000-0000-4000-8000-000000000001', '2026-11-22T07:31:00.000Z'),
    beanId: beans[0]!.id,
    machineId: MACHINE_IDS.express,
    openedAt: '2026-11-22T07:31:00.000Z',
    finishedAt: null,
  },
  {
    ...meta('a0000000-0000-4000-8000-000000000002', '2026-11-01T07:31:00.000Z'),
    beanId: beans[1]!.id,
    machineId: MACHINE_IDS.express,
    openedAt: '2026-11-01T07:31:00.000Z',
    finishedAt: '2026-11-20T07:31:00.000Z',
  },
];

export const currentBagId = bags[0]!.id;

type ShotSeed = [
  day: string,
  grind: number,
  time: number,
  yieldG: number,
  predictedTime: number,
  tags: Shot['feedbackTags'],
  rating: number | null,
];

const seeds: ShotSeed[] = [
  ['2026-11-01T07:40:00.000Z', 6, 19, 40, 25.2, ['sour', 'too_fast'], 2],
  ['2026-11-02T07:40:00.000Z', 4, 33, 36, 28.9, ['bitter', 'too_slow'], 2],
  ['2026-11-04T07:40:00.000Z', 5, 26, 36, 29.0, [], 4],
  ['2026-11-22T07:40:00.000Z', 5, 22, 37, 24.2, ['sour'], 3],
  ['2026-11-24T07:40:00.000Z', 4, 29.5, 36, 28.1, ['great'], 5],
  ['2026-11-26T07:40:00.000Z', 4, 28, 36, 28.9, [], 4],
  ['2026-11-28T07:40:00.000Z', 4, 27.4, 36.5, 28.0, ['great'], 5],
  ['2026-11-30T07:40:00.000Z', 5, 26.8, 36, 27.5, ['great'], 5],
];

export const shots: Shot[] = seeds.map(([at, grind, time, yieldG, predictedTime, tags, rating], i) => ({
  ...meta(`c0000000-0000-4000-8000-00000000000${i}`, at),
  bagId: i < 3 ? bags[1]!.id : bags[0]!.id,
  machineId: MACHINE_IDS.express,
  grindSetting: grind,
  doseG: 18,
  yieldG,
  timeS: time,
  feedbackTags: tags,
  rating,
  notes: i === 4 ? 'Sweet, juicy. Keep this.' : null,
  predictedSetting: grind,
  predictedTime,
  pulledAt: at,
}));

/** Brew card fixture: PredictionResult plus predict()'s status fields the badge reads. */
export const prediction: PredictionResult & { status: 'taste'; shotsUsed: number } = {
  status: 'taste',
  shotsUsed: 5,
  setting: 5,
  range: [4, 6],
  confidence: 0.62,
  expectedTime: 27.5,
  reasons: [
    'Your last shot at 4 ran 27.4 s and tasted great',
    'Light, washed beans usually need a step finer than medium roasts',
    'Beans are 11 days off roast: flow is settling',
  ],
};

export const scanResult: ScanResponse = {
  mode: 'mock',
  profile: {
    roaster: 'Northside Roasters',
    name: 'Guji Hambela',
    origin: 'Ethiopia',
    region: 'Guji',
    altitudeM: 2100,
    variety: 'Heirloom',
    process: 'natural',
    roastLevel: 'light',
    roastDate: '2026-11-24',
    tastingNotes: ['blueberry', 'cacao nib', 'florals'],
  },
  confidence: {
    roaster: 0.97,
    name: 0.93,
    origin: 0.99,
    region: 0.9,
    altitudeM: 0.58,
    variety: 0.6,
    process: 0.88,
    roastLevel: 0.55,
    roastDate: 0.81,
    tastingNotes: 0.85,
  },
  warnings: [],
};

/** What the label said for the low-confidence fields (review demo, `?stage=review`). */
export const scanEvidence: Partial<Record<keyof ScanResponse['profile'], string>> = {
  altitudeM: '2,000–2,200 masl',
  variety: 'Ethiopian landraces',
  roastLevel: 'Roasted for filter & espresso',
};

export type MachinePreset = { key: string; label: string; fields: Partial<MachineFields> & Pick<MachineFields, 'name' | 'scaleMin' | 'scaleMax'> };

export const MACHINE_PRESETS: MachinePreset[] = [
  {
    key: 'sage-barista-express',
    label: 'Sage / Breville Barista Express',
    fields: { name: 'Barista Express', brand: 'Sage', scaleMin: 1, scaleMax: 16, step: 1, stepped: true, secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 } },
  },
  {
    key: 'sage-barista-pro',
    label: 'Sage / Breville Barista Pro',
    fields: { name: 'Barista Pro', brand: 'Sage', scaleMin: 1, scaleMax: 30, step: 1, stepped: true, secondaryAdjustment: { name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 } },
  },
  {
    key: 'niche-zero',
    label: 'Niche Zero',
    fields: { name: 'Niche Zero', brand: 'Niche', scaleMin: 0, scaleMax: 50, step: 0.5, stepped: false },
  },
  {
    key: 'df64',
    label: 'DF64',
    fields: { name: 'DF64', brand: 'Turin', scaleMin: 0, scaleMax: 90, step: 0.5, stepped: false },
  },
  {
    key: 'baratza-encore-esp',
    label: 'Baratza Encore ESP',
    fields: { name: 'Encore ESP', brand: 'Baratza', scaleMin: 1, scaleMax: 40, step: 1, stepped: true },
  },
];

export const findMachine = (id: string | undefined) => machines.find((m) => m.id === id);
export const findBean = (id: string | undefined) => beans.find((b) => b.id === id);
export const shotsForBag = (bagId: string) => shots.filter((s) => s.bagId === bagId);
