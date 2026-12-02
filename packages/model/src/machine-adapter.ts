// Thin, typed adapter between the legacy Barista-Express model and a Machine
// config (docs/CONTRACTS.md, `Machine`). Phase 0: documents the mapping and
// gives Phase 1 one place to parametrise. It does not change the algorithm: for
// the Barista Express itself the mapping is the identity (see the tests).
//
// Legacy assumption            -> Machine field / Phase-1 plan
// ---------------------------------------------------------------------------
// minSetting 1, maxSetting 16  -> scaleMin, scaleMax (min = finest)
// integer steps (Math.round)   -> step, stepped. Legacy always rounds to whole
//                                 numbers; correct only for step = 1, stepped.
// dose 18 g                    -> defaultDose
// ratio 2                      -> defaultRatio
// window 25–30 s               -> targetTimeMin, targetTimeMax
// secondsPerStep 3 (prior k)   -> scaled by scale span: 3 s/step over a 15-step
//   minK 0.5, maxK 12             dial = 45 s per full scale. Phase 1 stores k in
//                                 normalised units (s per full scale) so the
//                                 prior transfers across machines.
// defaultStart 5, roast ±1     -> mapped proportionally onto the scale
//                                 (5 on 1–16 = 26.7 % of the span).
// "inner burr" notes           -> secondaryAdjustment (text is hard-coded in legacy)
// learned history              -> Machine.learnedParams (opaque JSON owned by
//                                 this package). Legacy recomputes it from all
//                                 bags each time; Phase 1 persists a summary.

import type { Machine } from '../../shared/src/entities';
import type { PredictionResult } from '../../shared/src/prediction';
import { BARISTA_EXPRESS_PRESET } from '../../shared/src/presets';
import {
  DEFAULTS,
  round1,
  type DialInOptions,
  type HistoryInput,
  type LegacyBag,
  type OptionsInput,
  type Recommendation,
  startingSetting,
  targetTime,
} from './dialin';

// NOTE: types come from packages/shared by relative path until the workspace
// dependency (@beanz/shared) is linked; they are type-only imports.

/** The subset of Machine the model needs. */
export type MachineConfig = Pick<
  Machine,
  | 'scaleMin'
  | 'scaleMax'
  | 'step'
  | 'stepped'
  | 'defaultDose'
  | 'defaultRatio'
  | 'targetTimeMin'
  | 'targetTimeMax'
  | 'secondaryAdjustment'
>;

/**
 * The machine the legacy model was written for (Sage/Breville Barista Express), derived
 * from the canonical preset in packages/shared (presets.ts). test/machine-adapter.test.ts
 * checks it still matches the legacy DEFAULTS (dial 1–16, 18 g, 1:2, 25–30 s).
 */
export const BARISTA_EXPRESS: Readonly<MachineConfig> = (() => {
  const m = BARISTA_EXPRESS_PRESET.machine;
  return Object.freeze({
    scaleMin: m.scaleMin,
    scaleMax: m.scaleMax,
    step: m.step,
    stepped: m.stepped,
    defaultDose: m.defaultDose,
    defaultRatio: m.defaultRatio,
    targetTimeMin: m.targetTimeMin,
    targetTimeMax: m.targetTimeMax,
    secondaryAdjustment: m.secondaryAdjustment ? { ...m.secondaryAdjustment } : null,
  });
})();

const LEGACY_SPAN = DEFAULTS.maxSetting - DEFAULTS.minSetting; // 15 steps

export interface LegacyMapping {
  options: Partial<DialInOptions>;
  /** Legacy assumptions that do not hold for this machine (Phase 1 must fix these). */
  caveats: string[];
}

/** Map a machine config onto legacy options. Identity for the Barista Express. */
export function legacyOptionsForMachine(m: MachineConfig): LegacyMapping {
  const span = m.scaleMax - m.scaleMin;
  const perUnit = LEGACY_SPAN / span; // legacy steps per machine unit
  const options: Partial<DialInOptions> = {
    minSetting: m.scaleMin,
    maxSetting: m.scaleMax,
    dose: m.defaultDose,
    ratio: m.defaultRatio,
    timeMin: m.targetTimeMin,
    timeMax: m.targetTimeMax,
    secondsPerStep: DEFAULTS.secondsPerStep * perUnit,
    minK: DEFAULTS.minK * perUnit,
    maxK: DEFAULTS.maxK * perUnit,
    defaultStart: m.scaleMin + ((DEFAULTS.defaultStart - DEFAULTS.minSetting) / LEGACY_SPAN) * span,
  };
  const caveats: string[] = [];
  if (m.step !== 1 || !m.stepped)
    caveats.push('Legacy rounds settings to whole numbers; needs snapping to the machine step / stepless output.');
  if (span !== LEGACY_SPAN)
    caveats.push('Roast offsets (±1), robust/prior strengths and the k prior are in Barista-Express step units.');
  if (!m.secondaryAdjustment) caveats.push('Legacy out-of-range notes mention an inner burr this machine lacks.');
  return { options, caveats };
}

/** Inverse view: the machine config implied by legacy options (defaults -> Barista Express). */
export function machineConfigFromLegacyOptions(opts?: OptionsInput): MachineConfig {
  const o = { ...DEFAULTS, ...opts };
  return {
    ...BARISTA_EXPRESS,
    scaleMin: o.minSetting,
    scaleMax: o.maxSetting,
    defaultDose: o.dose,
    defaultRatio: o.ratio,
    targetTimeMin: o.timeMin,
    targetTimeMax: o.timeMax,
  };
}

const PROVISIONAL_CONFIDENCE: Record<Recommendation['sensitivitySource'], number> = {
  'starting guess': 0.2,
  history: 0.35,
  'this bag': 0.5,
  'this bag + history': 0.6,
};

/**
 * Provisional mapping of a legacy Recommendation to the contract's PredictionResult.
 * `range` = settings whose predicted time stays within ±half the target window;
 * `confidence` is a hand-set heuristic on the k source. Phase 4 replaces both with
 * posterior-based values.
 */
export function toPredictionResult(rec: Recommendation, opts?: OptionsInput): PredictionResult {
  const o = { ...DEFAULTS, ...opts };
  const k = Math.max(rec.secondsPerStep, o.minK);
  const halfWidth = (o.timeMax - o.timeMin) / 2 / k;
  const centre = rec.status === 'dialed' ? rec.setting : rec.exactSetting;
  const clampS = (x: number) => Math.min(o.maxSetting, Math.max(o.minSetting, x));
  const lo = clampS(Math.floor(Math.min(centre - halfWidth, rec.setting)));
  const hi = clampS(Math.ceil(Math.max(centre + halfWidth, rec.setting)));
  const diff = round1(rec.lastNormalisedTime - rec.targetTime);
  const reasons: string[] = [];
  if (rec.status === 'dialed') reasons.push(`Last shot (${rec.lastNormalisedTime} s) was in the target window`);
  else if (rec.status === 'fast') reasons.push(`Last shot ran ${Math.abs(diff)} s fast of the ${rec.targetTime} s target`);
  else if (rec.status === 'slow') reasons.push(`Last shot ran ${diff} s slow of the ${rec.targetTime} s target`);
  else reasons.push(`Time was in the window, so taste moved the target to ${rec.targetTime} s`);
  reasons.push(`About ${rec.secondsPerStep} s per grind step (${rec.sensitivitySource})`);
  reasons.push(...rec.notes);
  return {
    setting: rec.setting,
    range: [lo, hi],
    confidence: rec.status === 'dialed' ? 0.9 : PROVISIONAL_CONFIDENCE[rec.sensitivitySource],
    expectedTime: Math.max(0.1, rec.predictedTime),
    reasons,
  };
}

/** PredictionResult for a bag with no shots yet (legacy startingSetting, ±1 step). */
export function startingPredictionResult(
  roast: LegacyBag['roast'],
  history?: HistoryInput,
  opts?: OptionsInput,
): PredictionResult {
  const o = { ...DEFAULTS, ...opts };
  const setting = startingSetting(roast, history, o);
  const learned = history?.startByRoast && roast != null && Object.hasOwn(history.startByRoast, roast);
  return {
    setting,
    range: [Math.max(o.minSetting, setting - 1), Math.min(o.maxSetting, setting + 1)],
    confidence: learned ? 0.3 : 0.15,
    expectedTime: targetTime(undefined, history, o),
    reasons: [
      learned
        ? `Your previous ${roast} bags dialled in near ${setting}`
        : `Default start for ${roast ?? 'unknown'} roast on this grinder`,
    ],
  };
}
