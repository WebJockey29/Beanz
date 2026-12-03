import { z } from 'zod';
import { Id, IsoDate, RecordMeta, Timestamp } from './common';

// ---------------------------------------------------------------------------
// Machine (grinder / espresso machine)

export const SecondaryAdjustment = z.object({
  /** e.g. "Inner burr" */
  name: z.string().trim().min(1).max(60),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  /** Current position. */
  value: z.number(),
});
export type SecondaryAdjustment = z.infer<typeof SecondaryAdjustment>;

const machineFieldsShape = {
  name: z.string().trim().min(1).max(80),
  brand: z.string().trim().max(80).nullable(),
  model: z.string().trim().max(80).nullable(),
  /** Finest end of the grind scale. */
  scaleMin: z.number(),
  /** Coarsest end of the grind scale. */
  scaleMax: z.number(),
  /** Smallest adjustment (1 for a stepped 1–16 dial; e.g. 0.25 for a marked stepless collar). */
  step: z.number().positive(),
  /** true = discrete clicks, false = stepless. */
  stepped: z.boolean(),
  /** Optional labels for a labelled scale, one per step from scaleMin to scaleMax. */
  scaleLabels: z.array(z.string().max(20)).max(200).nullable(),
  secondaryAdjustment: SecondaryAdjustment.nullable(),
  defaultDose: z.number().positive().max(40),
  /** Output / input, e.g. 2 for 18 g → 36 g. */
  defaultRatio: z.number().positive().max(10),
  targetTimeMin: z.number().positive().max(120),
  targetTimeMax: z.number().positive().max(120),
  /** Owned by packages/model (per-machine sensitivity etc.). Opaque to the API. */
  learnedParams: z.record(z.string(), z.unknown()).nullable(),
  /**
   * Built-in preset this machine was created from (`MACHINE_PRESETS[].id`), or null for a custom
   * machine. Optional for backward compatibility (absent in a sync push = keep the stored value).
   * Lets the server merge a duplicate preset machine onboarded offline (CONTRACTS.md §4).
   */
  presetId: z.string().trim().min(1).max(80).nullable().optional(),
};

export const MACHINE_DEFAULTS = {
  brand: null,
  model: null,
  step: 1,
  stepped: true,
  scaleLabels: null,
  secondaryAdjustment: null,
  defaultDose: 18,
  defaultRatio: 2,
  targetTimeMin: 25,
  targetTimeMax: 30,
  learnedParams: null,
  presetId: null,
} as const;

type MachineRangeCheck = {
  scaleMin?: number;
  scaleMax?: number;
  targetTimeMin?: number;
  targetTimeMax?: number;
};

/** Cross-field rules shared by create, update (after merge) and sync. */
export function machineRangeIssues(m: MachineRangeCheck): string[] {
  const issues: string[] = [];
  if (m.scaleMin !== undefined && m.scaleMax !== undefined && !(m.scaleMin < m.scaleMax))
    issues.push('scaleMin must be less than scaleMax');
  if (m.targetTimeMin !== undefined && m.targetTimeMax !== undefined && m.targetTimeMin > m.targetTimeMax)
    issues.push('targetTimeMin must not exceed targetTimeMax');
  return issues;
}

const withMachineRanges = <T extends z.ZodType<MachineRangeCheck>>(schema: T) =>
  schema.superRefine((m, ctx) => {
    for (const message of machineRangeIssues(m)) ctx.addIssue({ code: 'custom', message });
  });

export const MachineFields = z.object(machineFieldsShape);
export type MachineFields = z.infer<typeof MachineFields>;

export const Machine = z.object({
  ...RecordMeta.shape,
  ...machineFieldsShape,
  /**
   * Server-set, read-only. On a tombstone: the live machine this duplicate was merged into.
   * The client re-points anything local that references this id (CONTRACTS.md §4). Optional so
   * older cached records still validate; the server always returns it.
   */
  mergedIntoId: Id.nullable().optional(),
});
export type Machine = z.infer<typeof Machine>;

/** POST /api/machines. `id` is optional: send a client UUID for offline-first creation. */
export const MachineCreate = withMachineRanges(
  z.object({
    id: Id.optional(),
    name: machineFieldsShape.name,
    scaleMin: machineFieldsShape.scaleMin,
    scaleMax: machineFieldsShape.scaleMax,
    brand: machineFieldsShape.brand.optional(),
    model: machineFieldsShape.model.optional(),
    step: machineFieldsShape.step.optional(),
    stepped: machineFieldsShape.stepped.optional(),
    scaleLabels: machineFieldsShape.scaleLabels.optional(),
    secondaryAdjustment: machineFieldsShape.secondaryAdjustment.optional(),
    defaultDose: machineFieldsShape.defaultDose.optional(),
    defaultRatio: machineFieldsShape.defaultRatio.optional(),
    targetTimeMin: machineFieldsShape.targetTimeMin.optional(),
    targetTimeMax: machineFieldsShape.targetTimeMax.optional(),
    learnedParams: machineFieldsShape.learnedParams.optional(),
    presetId: machineFieldsShape.presetId,
  }),
);
export type MachineCreate = z.infer<typeof MachineCreate>;

/** PATCH /api/machines/:id. Any subset of fields; cross-field rules are checked after merging. */
export const MachineUpdate = MachineFields.partial().strict();
export type MachineUpdate = z.infer<typeof MachineUpdate>;

// ---------------------------------------------------------------------------
// Bean (machine-independent bean profile)

export const ROAST_LEVELS = ['light', 'medium_light', 'medium', 'medium_dark', 'dark'] as const;
export const RoastLevel = z.enum(ROAST_LEVELS);
export type RoastLevel = z.infer<typeof RoastLevel>;

export const PROCESSES = ['washed', 'natural', 'honey', 'anaerobic', 'wet_hulled', 'other'] as const;
export const Process = z.enum(PROCESSES);
export type Process = z.infer<typeof Process>;

/** Label-extraction v1 fields (docs/MODEL.md §6.1). */
export const SPECIES = ['arabica', 'robusta', 'arabica_robusta', 'other'] as const;
export const Species = z.enum(SPECIES);
export type Species = z.infer<typeof Species>;

export const ROAST_DEGREE_SCALES = ['agtron', 'colorette', 'other'] as const;
export const RoastDegreeScale = z.enum(ROAST_DEGREE_SCALES);
export type RoastDegreeScale = z.infer<typeof RoastDegreeScale>;

/** What `roastLevel` rests on: printed roast words, a colour/scale descriptor, a roast-degree number, or nothing. */
export const ROAST_LEVEL_BASES = ['stated', 'colour_or_scale', 'roast_degree', 'none'] as const;
export const RoastLevelBasis = z.enum(ROAST_LEVEL_BASES);
export type RoastLevelBasis = z.infer<typeof RoastLevelBasis>;

export const INTENDED_USES = ['espresso', 'filter', 'omni', 'other'] as const;
export const IntendedUse = z.enum(INTENDED_USES);
export type IntendedUse = z.infer<typeof IntendedUse>;

const AltitudeM = z.number().int().min(0).max(5000);

export const BEAN_SOURCES = ['scan', 'manual', 'import'] as const;
export const BeanSource = z.enum(BEAN_SOURCES);
export type BeanSource = z.infer<typeof BeanSource>;

/** Field name → extraction confidence in [0, 1]. */
export const FieldConfidence = z.record(z.string(), z.number().min(0).max(1));
export type FieldConfidence = z.infer<typeof FieldConfidence>;

const beanFieldsShape = {
  roaster: z.string().trim().max(120).nullable(),
  name: z.string().trim().min(1).max(160),
  origin: z.string().trim().max(120).nullable(),
  region: z.string().trim().max(120).nullable(),
  /** Growing altitude in metres (midpoint if the label gives a range). */
  altitudeM: z.number().int().min(0).max(5000).nullable(),
  variety: z.string().trim().max(160).nullable(),
  process: Process.nullable(),
  roastLevel: RoastLevel.nullable(),
  roastDate: IsoDate.nullable(),
  tastingNotes: z.array(z.string().trim().min(1).max(60)).max(20),
  source: BeanSource,
  /** Opaque reference to a stored (EXIF-stripped) label image, if kept. */
  scanImageRef: z.string().max(500).nullable(),
  extractionConfidence: FieldConfidence.nullable(),
  /**
   * Decaffeinated (label or user). Optional so older clients and cached records stay valid; the
   * server stores false when absent on create, and always returns it.
   */
  isDecaf: z.boolean().optional(),
  // Extraction v1 fields (all nullable; optional in the type so older clients and cached records
  // stay valid; the server stores null when absent and always returns them).
  producer: z.string().trim().max(160).nullable().optional(),
  /** [min, max] growing altitude in metres; min = max for a single value. `altitudeM` is the midpoint. */
  altitudeRangeM: z
    .tuple([AltitudeM, AltitudeM])
    .refine(([lo, hi]) => lo <= hi, 'altitudeRangeM must be [min, max]')
    .nullable()
    .optional(),
  species: Species.nullable().optional(),
  /** Robusta share of the blend, 0–100. */
  robustaPct: z.number().int().min(0).max(100).nullable().optional(),
  /** Printed roast-degree number (e.g. Agtron 58); its scale is `roastDegreeScale`. */
  roastDegree: z.number().min(0).max(200).nullable().optional(),
  roastDegreeScale: RoastDegreeScale.nullable().optional(),
  roastLevelBasis: RoastLevelBasis.nullable().optional(),
  bestBeforeDate: IsoDate.nullable().optional(),
  isBlend: z.boolean().nullable().optional(),
  intendedUse: IntendedUse.nullable().optional(),
  netWeightG: z.number().int().min(1).max(100_000).nullable().optional(),
};

export const BeanFields = z.object(beanFieldsShape);
export type BeanFields = z.infer<typeof BeanFields>;

export const Bean = z.object({ ...RecordMeta.shape, ...beanFieldsShape });
export type Bean = z.infer<typeof Bean>;

export const BeanCreate = BeanFields.partial()
  .extend({ id: Id.optional(), name: beanFieldsShape.name })
  .strict();
export type BeanCreate = z.infer<typeof BeanCreate>;

export const BeanUpdate = BeanFields.partial().strict();
export type BeanUpdate = z.infer<typeof BeanUpdate>;

// ---------------------------------------------------------------------------
// Bag (one physical bag of a bean, used on a machine)

const bagFieldsShape = {
  beanId: Id,
  /** Machine this bag is mostly dialled in on (optional). */
  machineId: Id.nullable(),
  openedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /**
   * Beans of this bag were stored frozen and ground from frozen. Per bag, not per bean: the same
   * bean can be bought twice and frozen once. Optional (server stores false when absent on create).
   */
  frozen: z.boolean().optional(),
};

export const BagFields = z.object(bagFieldsShape);
export type BagFields = z.infer<typeof BagFields>;

export const Bag = z.object({ ...RecordMeta.shape, ...bagFieldsShape });
export type Bag = z.infer<typeof Bag>;

export const BagCreate = BagFields.partial()
  .extend({ id: Id.optional(), beanId: Id })
  .strict();
export type BagCreate = z.infer<typeof BagCreate>;

export const BagUpdate = BagFields.partial().strict();
export type BagUpdate = z.infer<typeof BagUpdate>;

// ---------------------------------------------------------------------------
// Shot

export const FEEDBACK_TAGS = [
  'bitter',
  'sour',
  'harsh',
  'watery',
  'too_fast',
  'too_slow',
  'channeling',
  'great',
] as const;
export const FeedbackTag = z.enum(FEEDBACK_TAGS);
export type FeedbackTag = z.infer<typeof FeedbackTag>;

export const Rating = z.number().int().min(1).max(5);

const shotFieldsShape = {
  bagId: Id,
  machineId: Id,
  grindSetting: z.number(),
  doseG: z.number().positive().max(40),
  yieldG: z.number().positive().max(200).nullable(),
  timeS: z.number().positive().max(300).nullable(),
  feedbackTags: z.array(FeedbackTag).max(FEEDBACK_TAGS.length),
  rating: Rating.nullable(),
  notes: z.string().max(2000).nullable(),
  /** What the model recommended before this shot (for evaluation). */
  predictedSetting: z.number().nullable(),
  predictedTime: z.number().positive().nullable(),
  /** When the shot was pulled (client clock). */
  pulledAt: Timestamp,
  /**
   * Secondary adjustment (inner burr) position when the shot was pulled, or null if unknown.
   * Optional so older clients stay valid; the server stores null when absent on create and always returns it.
   */
  secondarySetting: z.number().nullable().optional(),
};

export const ShotFields = z.object(shotFieldsShape);
export type ShotFields = z.infer<typeof ShotFields>;

export const Shot = z.object({ ...RecordMeta.shape, ...shotFieldsShape });
export type Shot = z.infer<typeof Shot>;

export const ShotCreate = ShotFields.partial()
  .extend({
    id: Id.optional(),
    bagId: Id,
    machineId: Id,
    grindSetting: shotFieldsShape.grindSetting,
    doseG: shotFieldsShape.doseG,
  })
  .strict();
export type ShotCreate = z.infer<typeof ShotCreate>;

export const ShotUpdate = ShotFields.partial().strict();
export type ShotUpdate = z.infer<typeof ShotUpdate>;

export const ListResponse = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) });

// ---------------------------------------------------------------------------
// Paged lists (GET /api/beans, /api/bags, /api/shots): newest first, keyset pagination.

export const LIST_LIMIT_DEFAULT = 50;
export const LIST_LIMIT_MAX = 200;

/** Opaque page cursor returned as `nextCursor`; pass back as `?cursor=`. */
export const PageCursor = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/, 'cursor must be a nextCursor value from a previous page');

const pageQueryShape = {
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).default(LIST_LIMIT_DEFAULT),
  cursor: PageCursor.optional(),
};

/** `GET /api/beans?limit&cursor` (ordered by createdAt, newest first). */
export const BeanListQuery = z.object(pageQueryShape).strict();
export type BeanListQuery = { limit?: number; cursor?: string };

/** `GET /api/bags?beanId&machineId&limit&cursor` (ordered by createdAt, newest first). */
export const BagListQuery = z.object({ ...pageQueryShape, beanId: Id.optional(), machineId: Id.optional() }).strict();
export type BagListQuery = BeanListQuery & { beanId?: string; machineId?: string };

/** `GET /api/shots?bagId&machineId&limit&cursor` (ordered by pulledAt, newest first). */
export const ShotListQuery = z.object({ ...pageQueryShape, bagId: Id.optional(), machineId: Id.optional() }).strict();
export type ShotListQuery = BeanListQuery & { bagId?: string; machineId?: string };

/** A page of a list. `nextCursor` is null on the last page. */
export const PageResponse = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: PageCursor.nullable() });
export type Page<T> = { items: T[]; nextCursor: string | null };

