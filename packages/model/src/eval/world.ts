// Phase 1 closed-loop simulator for comparing model candidates on any machine.
//
// The world is defined on the normalised scale u ∈ [0, 1] (so the same coffee physics
// runs on a 1–16 dial, a stepless 0–40 collar or a 1–30 stepped grinder). Sizes are
// quoted in Barista-Express steps (1 step = 1/15 of the scale). Two truths:
//
//  'linear'    The Phase 0 world (t36 = a − k·setting, σ 1 s, 5 % channeling, −0.2 s/shot,
//              taste follows time), re-implemented in u for any machine. Continuity check.
//  'realistic' docs/research/GRIND_SCIENCE.md §6.0/§6.3 (second pass):
//    shape     t = (1−c)·[t* − k(u−u*)] + c·[δ + (t*−δ)·exp(−β(u−u*))],  c ~ U(0, 1) per machine,
//              β = k/(t*−δ): linear (Cameron 2020) … convex (Smrke 2024), same slope at target
//    cliff     optional: finer than u* − 3 steps the time rises to a 60–70 s plateau (clogging)
//    noise     multiplicative CV ~ U(4, 6) % near target → 2× at 3 steps finer, + 0.5 s additive
//    channel   3 % at the ideal setting → 15 % at 3 steps finer (cap 35 %); runs 15–40 % fast,
//              tasted sour+bitter or tagged channeling
//    beans     5 roast levels, true roast effect ≈ legacy offsets × N(1, 0.5), sign wrong 10 %;
//              process/decaf/altitude effects drawn around the hand-set priors (wide);
//              bag idiosyncrasy sd 0.8 step
//    fresh     roast-dependent CO₂ effect A·r_roast·exp(−days/τ), r = 0.5/1/1.85, τ ~ U(7, 21) d,
//              sign per user (±) unless forced; noise ×1.5 under 7 days
//    aging     slow per-user drift 0.05–0.3 s per shot (faster)
//    taste     preference clusters 57 % (sweet spot ~27 s) / 43 % (~28.5 s, wider); perceived
//              taste noisy (sd 0.5 on a ±2.5 s scale), 70 % report, 20 % sour↔bitter confusion,
//              rating 50 %
//    yield     user stops at 36 ± 1.5 g; flow is not linear in time (exponent 1.15), so the
//              model's yield normalisation is slightly wrong
//    user      10 % of shots pulled one resolution step off the recommendation
//    inner burr optional re-zero mid-history: the dial-in position jumps, slope kept
//
// Every shot draws the same number of random numbers whatever the model does, so all
// candidates face the same world (common random numbers → paired comparison).

import type { FeedbackTag, RoastLevel } from '../../../shared/src/entities';
import type { BeanFeatures } from '../bean-prior';
import type { MachineInput, PastBag, ShotInput } from '../engine';
import { BARISTA_EXPRESS } from '../machine-adapter';
import { resolution, snapSetting, toU, fromU } from '../scale';
import { createRng, type Rng } from './rng';
import type { BagRecord, ShotRecord } from './simulator';

export type Truth = 'linear' | 'realistic';

export interface WorldConfig {
  seed: number;
  users: number;
  bagsPerUser: number;
  shotsPerBag: number;
  truth: Truth;
  machine: MachineInput;
  /** Realistic: plateau/clogging finer than u* − 3 steps. */
  cliff: boolean;
  /** Realistic: multiplier on noise CV and channeling probability. */
  noiseScale: number;
  /** Realistic: force the fresh-bean sign (+1 slower, −1 faster) or draw per user (0). */
  freshSign: -1 | 0 | 1;
  /** Bag index from which the inner burr is moved one step finer (re-zero), or null. */
  innerBurrChangeAt: number | null;
  /** Realistic: force curvature c (0 linear … 1 log-linear); null = U(0, 1). */
  curvature: number | null;
}

export const DEFAULT_WORLD: Readonly<WorldConfig> = Object.freeze({
  seed: 1,
  users: 200,
  bagsPerUser: 6,
  shotsPerBag: 10,
  truth: 'realistic',
  machine: BARISTA_EXPRESS,
  cliff: false,
  noiseScale: 1,
  freshSign: 0,
  innerBurrChangeAt: null,
  curvature: null,
});

export interface BagPredictor {
  /** Next setting to pull (machine units). Empty shots = first shot. */
  next(shots: readonly ShotInput[]): number;
  /** Predicted t36 at `setting` from these shots (null if the model can't say). */
  predictTime(shots: readonly ShotInput[], setting: number): number | null;
}

export interface Candidate {
  name: string;
  forBag(machine: MachineInput, past: readonly PastBag[], bean: BeanFeatures): BagPredictor;
}

const STEPS = 15;
const ROASTS5: readonly RoastLevel[] = ['light', 'medium_light', 'medium', 'medium_dark', 'dark'];
const ROASTS3: readonly RoastLevel[] = ['light', 'medium', 'dark'];
const ROAST_IDX: Record<RoastLevel, number> = { light: -2, medium_light: -1, medium: 0, medium_dark: 1, dark: 2 };
const CO2: Record<RoastLevel, number> = { light: 0.5, medium_light: 0.75, medium: 1, medium_dark: 1.4, dark: 1.85 };
const PROCESSES = ['washed', 'washed', 'washed', 'natural', 'natural', 'honey', 'anaerobic'] as const;
const DELTA = 6;
const TARGET_YIELD_RATIO = 2;

function seedFor(seed: number, user: number, bag: number): number {
  return (Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(user + 1, 0x85ebca6b) ^ Math.imul(bag + 7, 0xc2b2ae35)) >>> 0;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

interface UserWorld {
  kStep: number; // s per BE step at the target
  curvature: number;
  offsetSteps: number;
  pref: number;
  cv: number;
  driftSecPerShot: number;
  freshSign: number;
  freshA: number;
  freshTau: number;
  roastScale: number;
  natural: number;
  honey: number;
  anaerobic: number;
  decaf: number;
  altitudePer500: number;
  plateau: number;
}

function drawUser(rng: Rng, c: WorldConfig): UserWorld {
  const realistic = c.truth === 'realistic';
  const kStep = rng.uniform(2, 5);
  const curvature = rng.uniform(0, 1);
  const offsetSteps = rng.normal(0, 1.5);
  const cluster = rng.next() < 0.57;
  const prefRealistic = cluster ? rng.normal(27, 0.8) : rng.normal(28.5, 1.2);
  const prefLinear = rng.uniform(26, 29);
  const cv = rng.uniform(0.04, 0.06);
  const drift = rng.uniform(0.05, 0.3);
  const freshSign = rng.next() < 0.5 ? -1 : 1;
  const freshA = rng.uniform(0.5, 1.5);
  const freshTau = rng.uniform(7, 21);
  const roastSign = rng.next() < 0.9 ? 1 : -1;
  const roastScale = roastSign * Math.abs(rng.normal(1, 0.5));
  const natural = rng.normal(0.3, 0.5);
  const honey = rng.normal(0.15, 0.5);
  const anaerobic = rng.normal(0, 0.5);
  const decaf = rng.normal(0, 1);
  const altitudePer500 = rng.normal(-0.2, 0.3);
  const plateau = rng.uniform(60, 70);
  return {
    kStep,
    curvature: realistic ? (c.curvature ?? curvature) : 0,
    offsetSteps,
    pref: realistic ? clamp(prefRealistic, 25.5, 30) : prefLinear,
    cv,
    driftSecPerShot: realistic ? drift : 0.2,
    freshSign: c.freshSign || freshSign,
    freshA,
    freshTau,
    roastScale,
    natural,
    honey,
    anaerobic,
    decaf,
    altitudePer500,
    plateau,
  };
}

/** Noise-free t36 at u for a bag whose ideal (t = pref) position at this shot is uStar. */
function trueTime(w: UserWorld, kU: number, uStar: number, u: number, cliff: boolean): number {
  const t = (x: number) => {
    const lin = w.pref - kU * (x - uStar);
    const beta = kU / (w.pref - DELTA);
    const log = DELTA + (w.pref - DELTA) * Math.exp(-beta * (x - uStar));
    return (1 - w.curvature) * lin + w.curvature * log;
  };
  let time = t(u);
  const uClog = uStar - 3 / STEPS;
  if (cliff && u < uClog) {
    const tc = t(uClog);
    time = tc + (Math.max(w.plateau, tc) - tc) * (1 - Math.exp(-(uClog - u) * STEPS));
  }
  return clamp(time, 8, 90);
}

export interface WorldBagRecord extends BagRecord {
  bean: BeanFeatures;
}

/** Run one candidate through the world. Settings in the records are in Barista-Express steps (u × 15). */
export function runWorld(candidate: Candidate, partial: Partial<WorldConfig> = {}): WorldBagRecord[] {
  const c: WorldConfig = { ...DEFAULT_WORLD, ...partial };
  const realistic = c.truth === 'realistic';
  const records: WorldBagRecord[] = [];
  const baseMachine = c.machine;
  const res = resolution(baseMachine);
  const dose = baseMachine.defaultDose;
  const targetYield = dose * (baseMachine.defaultRatio ?? TARGET_YIELD_RATIO);

  for (let user = 0; user < c.users; user++) {
    const urng = createRng(seedFor(c.seed, user, -1));
    const w = drawUser(urng, c);
    const past: PastBag[] = [];
    let machine: MachineInput = baseMachine;

    for (let b = 0; b < c.bagsPerUser; b++) {
      const rng = createRng(seedFor(c.seed, user, b));
      // --- bag draws (fixed count) ---
      const roast = realistic ? rng.pick(ROASTS5) : rng.pick(ROASTS3);
      const process = rng.pick(PROCESSES);
      const decaf = rng.next() < 0.1;
      const altitude = Math.round(rng.uniform(900, 2300));
      const daysAtOpen = rng.uniform(4, 35);
      const idio = rng.normal(0, realistic ? 0.8 : 1);
      const kLog = rng.normal(0, 0.15);
      const burrJump = rng.normal(1.5, 0.5);

      let reZero = 0;
      if (c.innerBurrChangeAt !== null && b >= c.innerBurrChangeAt && baseMachine.secondaryAdjustment) {
        reZero = burrJump; // one step finer on the inner burr → dial-in moves coarser
        machine = {
          ...baseMachine,
          secondaryAdjustment: { ...baseMachine.secondaryAdjustment, value: baseMachine.secondaryAdjustment.value - 1 },
        };
      }

      let idealSteps: number;
      if (realistic) {
        let fx = ROAST_IDX[roast] * 0.5 * w.roastScale;
        if (process === 'natural') fx += w.natural;
        if (process === 'honey') fx += w.honey;
        if (process === 'anaerobic') fx += w.anaerobic;
        if (decaf) fx += w.decaf;
        if (altitude > 1500) fx += ((altitude - 1500) / 500) * w.altitudePer500;
        idealSteps = clamp(4 + w.offsetSteps + fx + idio, 0.5, 11) + reZero;
      } else {
        const mean = { light: 4, medium: 5, dark: 6 }[roast as 'light' | 'medium' | 'dark'];
        idealSteps = clamp(mean - 1 + w.offsetSteps + idio, 0.5, 11) + reZero;
      }
      const kU = w.kStep * STEPS * Math.exp(kLog);
      const bean: BeanFeatures = realistic
        ? { roastLevel: roast, process, isDecaf: decaf, altitudeM: altitude, daysSinceRoast: Math.round(daysAtOpen) }
        : { roastLevel: roast };

      const predictor = candidate.forBag(machine, past, bean);
      const shots: ShotInput[] = [];
      const recs: ShotRecord[] = [];
      const secondaryValue = machine.secondaryAdjustment?.value ?? null;

      for (let j = 0; j < c.shotsPerBag; j++) {
        // --- shot draws (fixed count) ---
        const z1 = rng.normal();
        const z2 = rng.normal();
        const chU = rng.next();
        const chLoss = rng.next();
        const yZ = rng.normal();
        const tasteZ = rng.normal();
        const reportU = rng.next();
        const confU = rng.next();
        const ratingU = rng.next();
        const noticeU = rng.next();
        const complyU = rng.next();
        const complyDir = rng.next();

        const day = daysAtOpen + j * 0.7;
        let shiftSteps: number;
        if (realistic) {
          const fresh = w.freshSign * w.freshA * CO2[roast] * Math.exp(-day / w.freshTau);
          shiftSteps = fresh - (w.driftSecPerShot * j) / w.kStep;
        } else shiftSteps = -(w.driftSecPerShot * j) / (kU / STEPS);
        const uStar = (idealSteps + shiftSteps) / STEPS;

        let setting = snapSetting(machine, predictor.next(shots));
        if (realistic && j > 0 && complyU < 0.1) setting = snapSetting(machine, setting + (complyDir < 0.5 ? -res : res));
        const u = toU(machine, setting);
        const predicted = j > 0 ? predictor.predictTime(shots, setting) : null;

        const tTrue = trueTime(w, kU, uStar, u, c.cliff);
        const finer = clamp((uStar - u) * STEPS, 0, 4.5);
        let observed: number;
        let channeled: boolean;
        if (realistic) {
          const fresh = day < 7 ? 1.5 : 1;
          const cliffNoise = c.cliff && finer > 3 ? 2 : 1;
          const cv = w.cv * c.noiseScale * (1 + Math.min(finer, 3) / 3) * fresh * cliffNoise;
          observed = tTrue * (1 + cv * z1) + 0.5 * z2;
          channeled = chU < Math.min(0.35, 0.03 * c.noiseScale * 5 ** (finer / 3));
          if (channeled) observed *= 0.6 + 0.25 * chLoss;
        } else {
          observed = tTrue + z1;
          channeled = chU < 0.05;
          if (channeled) observed -= 5 + 7 * chLoss;
        }
        observed = clamp(observed, 2 * DELTA, 90);

        const y = Math.max(targetYield * 0.6, targetYield + yZ * 1.5);
        const gamma = realistic ? 1.15 : 1;
        const time = DELTA + (observed - DELTA) * (y / targetYield) ** gamma;

        const tags: FeedbackTag[] = [];
        let rating: number | null = null;
        if (realistic) {
          if (channeled && noticeU < 0.4) tags.push('channeling');
          if (reportU < 0.7) {
            if (channeled && noticeU >= 0.4 && noticeU < 0.7) tags.push('sour', 'bitter');
            else {
              const z = (observed - w.pref) / 2.5 + 0.5 * tasteZ;
              let tag: FeedbackTag | null = z < -1 ? 'sour' : z > 1 ? 'bitter' : Math.abs(z) < 0.6 ? 'great' : null;
              if (confU < 0.2 && tag === 'sour') tag = 'bitter';
              else if (confU < 0.2 && tag === 'bitter') tag = 'sour';
              if (tag) tags.push(tag);
            }
          }
          if (ratingU < 0.5) {
            const z = Math.abs(observed - w.pref) / 2.5 + 0.3 * Math.abs(tasteZ);
            rating = channeled ? 2 : z < 0.4 ? 5 : z < 0.8 ? 4 : z < 1.2 ? 3 : 2;
          }
        } else if (reportU < 0.7) {
          if (channeled || observed < w.pref - 2.5) tags.push('sour');
          else if (observed > w.pref + 2.5) tags.push('bitter');
          else tags.push('great');
        }

        shots.push({ grindSetting: setting, doseG: dose, timeS: time, yieldG: y, feedbackTags: tags, rating });
        recs.push({
          index: j,
          setting: u * STEPS,
          exactSetting: null,
          idealSetting: uStar * STEPS,
          predictedTime: predicted,
          observedTime: observed,
          trueTime: tTrue,
          channeled,
        });
      }
      past.push({ shots, bean, secondaryValue });
      records.push({
        user,
        bagIndex: b,
        roast: roast as BagRecord['roast'],
        kTrue: kU / STEPS,
        pref: w.pref,
        shots: recs,
        bean,
      });
    }
  }
  return records;
}

/** Convert u-space BE steps back to a machine setting (for tests). */
export const stepsToSetting = (m: MachineInput, steps: number) => fromU(m, steps / STEPS);
