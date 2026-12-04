import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { FeedbackTag, FieldConfidence, SecondaryAdjustment } from '@beanz/shared';

/**
 * Global, monotonically increasing change counter. Every insert/update of a
 * synced row takes the next value; `/api/sync` uses it as the pull cursor.
 */
export const syncSeq = pgSequence('sync_seq');

const nextSeq = sql`nextval('sync_seq')`;

/** Columns every synced table has. */
const common = () => ({
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
  seq: bigint('seq', { mode: 'number' }).notNull().default(nextSeq),
});

// Row-level security is ENABLED on every table, with no policies: roles other than the table
// owner (Supabase's `anon` / `authenticated`, i.e. the Data API with the public anon key) can read
// or write nothing. The API connects as the owner, which RLS doesn't restrict (not FORCEd).
export const machines = pgTable(
  'machines',
  {
    ...common(),
    name: text('name').notNull(),
    brand: text('brand'),
    model: text('model'),
    scaleMin: doublePrecision('scale_min').notNull(),
    scaleMax: doublePrecision('scale_max').notNull(),
    step: doublePrecision('step').notNull().default(1),
    stepped: boolean('stepped').notNull().default(true),
    scaleLabels: jsonb('scale_labels').$type<string[]>(),
    secondaryAdjustment: jsonb('secondary_adjustment').$type<SecondaryAdjustment>(),
    defaultDose: doublePrecision('default_dose').notNull().default(18),
    defaultRatio: doublePrecision('default_ratio').notNull().default(2),
    targetTimeMin: doublePrecision('target_time_min').notNull().default(25),
    targetTimeMax: doublePrecision('target_time_max').notNull().default(30),
    learnedParams: jsonb('learned_params').$type<Record<string, unknown>>(),
    /** Built-in preset this machine was created from (`MACHINE_PRESETS[].id`), if any. */
    presetId: text('preset_id'),
    /**
     * Set on a tombstone that was merged into another machine of the same user (duplicate
     * onboarding on a device that had never synced, see CONTRACTS.md §4 "Duplicate machines").
     * Bags/shots later pushed with this id are re-pointed to the target.
     */
    mergedIntoId: uuid('merged_into_id'),
  },
  (t) => [index('machines_user_seq_idx').on(t.userId, t.seq)],
).enableRLS();

export const beans = pgTable(
  'beans',
  {
    ...common(),
    roaster: text('roaster'),
    name: text('name').notNull(),
    origin: text('origin'),
    region: text('region'),
    altitudeM: integer('altitude_m'),
    variety: text('variety'),
    process: text('process'),
    roastLevel: text('roast_level'),
    roastDate: date('roast_date', { mode: 'string' }),
    tastingNotes: jsonb('tasting_notes').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    source: text('source').notNull().default('manual'),
    scanImageRef: text('scan_image_ref'),
    extractionConfidence: jsonb('extraction_confidence').$type<FieldConfidence>(),
    isDecaf: boolean('is_decaf').notNull().default(false),
    // Extraction v1 fields (0005): all nullable.
    producer: text('producer'),
    altitudeRangeM: jsonb('altitude_range_m').$type<[number, number]>(),
    species: text('species'),
    robustaPct: integer('robusta_pct'),
    roastDegree: doublePrecision('roast_degree'),
    roastDegreeScale: text('roast_degree_scale'),
    roastLevelBasis: text('roast_level_basis'),
    bestBeforeDate: date('best_before_date', { mode: 'string' }),
    isBlend: boolean('is_blend'),
    intendedUse: text('intended_use'),
    netWeightG: integer('net_weight_g'),
  },
  (t) => [index('beans_user_seq_idx').on(t.userId, t.seq), index('beans_user_created_idx').on(t.userId, t.createdAt)],
).enableRLS();

export const bags = pgTable(
  'bags',
  {
    ...common(),
    beanId: uuid('bean_id')
      .notNull()
      .references(() => beans.id),
    machineId: uuid('machine_id').references(() => machines.id),
    openedAt: timestamp('opened_at', { withTimezone: true, mode: 'date' }),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
    frozen: boolean('frozen').notNull().default(false),
  },
  (t) => [
    index('bags_user_seq_idx').on(t.userId, t.seq),
    index('bags_bean_idx').on(t.beanId),
    index('bags_machine_idx').on(t.machineId),
    index('bags_user_created_idx').on(t.userId, t.createdAt),
  ],
).enableRLS();

export const shots = pgTable(
  'shots',
  {
    ...common(),
    bagId: uuid('bag_id')
      .notNull()
      .references(() => bags.id),
    machineId: uuid('machine_id')
      .notNull()
      .references(() => machines.id),
    grindSetting: doublePrecision('grind_setting').notNull(),
    doseG: doublePrecision('dose_g').notNull(),
    yieldG: doublePrecision('yield_g'),
    timeS: doublePrecision('time_s'),
    feedbackTags: jsonb('feedback_tags').$type<FeedbackTag[]>().notNull().default(sql`'[]'::jsonb`),
    rating: integer('rating'),
    notes: text('notes'),
    predictedSetting: doublePrecision('predicted_setting'),
    predictedTime: doublePrecision('predicted_time'),
    pulledAt: timestamp('pulled_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    secondarySetting: doublePrecision('secondary_setting'),
  },
  (t) => [
    index('shots_user_seq_idx').on(t.userId, t.seq),
    index('shots_bag_idx').on(t.bagId),
    index('shots_machine_idx').on(t.machineId),
    index('shots_user_pulled_idx').on(t.userId, t.pulledAt),
  ],
).enableRLS();

export const tables = { machines, beans, bags, shots } as const;

/**
 * Real (VISION_MODE=claude) scans per user per UTC day: the cost guard behind SCAN_DAILY_LIMIT.
 * Not synced and not exposed in JSON; old rows are harmless (one tiny row per user per day).
 */
export const scanUsage = pgTable(
  'scan_usage',
  {
    userId: uuid('user_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
).enableRLS();
export { nextSeq };
