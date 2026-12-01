// Beanz model v1.1: machine-parametrised Bayesian dial-in (docs/MODEL.md §5).
//
// Shot time t36 (normalised to the target yield, as in the legacy model) is
// transformed to y and modelled as linear in the normalised setting u ∈ [0, 1]:
//
//   y = a − b·u            form 'log':    y = ln(t36 − δ)   (research §6.2, convex in setting)
//                          form 'linear': y = t36           (the legacy form)
//
//   a   this bag's intercept, drifting per shot (beans age):  a_j = a_0 + d·j + random walk
//   b   sensitivity; per machine (pooled over bags, slowly forgotten), shrunk per bag
//   σ   shot noise in y units, learned from residuals (prior 1.2 s at the target)
//
// Current bag: a 2-state Kalman filter on (a, b) with a prior built from the
// machine's dial-in position u* (+ bean-feature offsets) and slope. Robust
// (Huber) updates; `channeling` shots are down-weighted. The posterior gives the
// recommended setting, its credible range and P(next shot in the window).
//
// Pure and deterministic: no I/O, no clock (pass `asOf` for bean age).

import type { FeedbackTag, RoastLevel, Shot } from '../../shared/src/entities';
import type { PredictionResult } from '../../shared/src/prediction';
import { beanPrior, type BeanFeatures, type FeaturePrior } from './bean-prior';
import { interpretFeedback, type FeedbackOptions, type ShotSignal } from './feedback';
import { inverse, normalCdf, solve, type Mat } from './linalg';
import type { MachineConfig } from './machine-adapter';
import { fromU, resolution, snapDown, snapSetting, snapUp, span, toU } from './scale';

export type TimeForm = 'linear' | 'log';

export interface EngineOptions {
  form: TimeForm;
  /** s; the log form models ln(t36 − delta). */
  delta: number;
  /** s; yield normalisation delay (legacy). */
  flowDelay: number;
  /** Prior sensitivity: seconds per full scale near the target (legacy 3 s/step × 15). */
  slopeSecPerScale: number;
  /** Prior sd of the machine sensitivity, relative. */
  slopeRelSd: number;
  /** Bean-to-bean variation of the sensitivity, relative sd. */
  bagSlopeRelSd: number;
  minSlopeSecPerScale: number;
  maxSlopeSecPerScale: number;
  /** Prior shot noise (s at the target). */
  noiseSdSec: number;
  /** Pseudo-shots behind the noise prior. */
  noisePriorShots: number;
  /** Learn σ from past residuals (false = fixed prior). */
  learnNoise: boolean;
  /** Prior within-bag drift, s per shot (beans age → faster). */
  driftSecPerShot: number;
  /** Prior sd of the drift (s per shot). */
  driftSdSec: number;
  /** Random-walk sd of the bag intercept per shot (s). */
  processSdSec: number;
  /** Huber cutoff in predictive sds. */
  robustC: number;
  /** Per-bag forgetting of machine-level evidence (burr wear, inner-burr changes). 1 = none. */
  forgetting: number;
  /** Default dial-in position (u) for a medium roast: legacy "start at 5" on 1–16. */
  startU: number;
  /** Prior sd of the machine's dial-in position (u): unit calibration, inner burr. */
  startMachineSdU: number;
  /** Prior bag-to-bag sd of the dial-in position (u), and its pseudo-bag count. */
  startBagSdU: number;
  startBagSdPriorBags: number;
  /** Pseudo-bags shrinking learned per-roast adjustments to the hand-set offsets. */
  roastPriorBags: number;
  /** Pseudo-shots at the window midpoint behind the preferred time. */
  preferencePriorShots: number;
  /** Dial-in shift (u) per secondary-adjustment step (e.g. inner burr), sign: lower = finer. */
  secondaryShiftU: number;
  /** Keep the setting only if the *model* predicts the window there (not just the last raw shot). */
  dialedFromModel: boolean;
  /** Ignore the time of shots tagged `channeling` entirely (else weight feedback.channelWeight). */
  skipChanneled: boolean;
  /** Weight of a shot logged without a yield: its raw time is used as if it hit dose × ratio
   *  (docs/MODEL.md §3.1). 0 = ignore such shots. */
  noYieldWeight: number;
  /** Largest single correction from the last shot's setting, in u (research §6.0: ≈ 4 Barista-Express steps). 0 = no cap. */
  maxStepU: number;
  /** If the last two clean shots at the current setting both missed the window on the same side and
   *  the model would stay, move one resolution step anyway (breaks rounding dead-zones). */
  unstick: boolean;
  /** z for the reported range (1.2816 = 80 % credible interval of the ideal setting). */
  rangeZ: number;
  feedback: Partial<FeedbackOptions>;
  /** ISO timestamp for bean age when shots carry no pulledAt. */
  asOf?: string | null;
}

export const ENGINE_DEFAULTS: Readonly<EngineOptions> = Object.freeze({
  form: 'linear',
  delta: 6,
  flowDelay: 6,
  slopeSecPerScale: 45,
  slopeRelSd: 0.5,
  bagSlopeRelSd: 0.2,
  minSlopeSecPerScale: 7.5,
  maxSlopeSecPerScale: 180,
  noiseSdSec: 1.2,
  noisePriorShots: 8,
  learnNoise: true,
  driftSecPerShot: -0.2,
  driftSdSec: 0.15,
  processSdSec: 0.3,
  robustC: 2.5,
  forgetting: 0.98,
  startU: 4 / 15,
  startMachineSdU: 1.5 / 15,
  startBagSdU: 1 / 15,
  startBagSdPriorBags: 3,
  roastPriorBags: 2,
  preferencePriorShots: 3,
  secondaryShiftU: 1.5 / 15,
  dialedFromModel: true,
  skipChanneled: false,
  noYieldWeight: 0.5,
  maxStepU: 4 / 15,
  unstick: true,
  rangeZ: 1.2816,
  feedback: {},
});

export type EngineOptionsInput = Partial<EngineOptions> | null | undefined;

/** The shot fields the model reads; a contract `Shot` satisfies it. */
export type ShotInput = Pick<Shot, 'grindSetting' | 'doseG'> &
  Partial<Pick<Shot, 'yieldG' | 'timeS' | 'rating' | 'pulledAt'>> & {
    feedbackTags?: readonly FeedbackTag[] | null;
  };

export interface PastBag {
  shots: readonly ShotInput[];
  bean?: BeanFeatures | null;
  /** Secondary adjustment (inner burr) position used for this bag, if known. */
  secondaryValue?: number | null;
}

/** A machine for the model: the scale/recipe fields, optionally with stored learnedParams. */
export type MachineInput = MachineConfig & {
  scaleLabels?: readonly string[] | null;
  learnedParams?: unknown;
};

/** Persisted per-machine knowledge (`Machine.learnedParams`), schema version 1. All slope/noise values in y units. */
export interface LearnedParams {
  version: 1;
  model: 'beanz-v1.1';
  form: TimeForm;
  /** s, the log-form offset the y units refer to. */
  delta: number;
  /** Machine sensitivity b (y per full scale): posterior mean and variance. */
  slope: { mean: number; var: number };
  /** Shot noise sd (y units). */
  noiseSd: number;
  /** Intercept drift per shot (y units). */
  driftPerShot: number;
  start: {
    /** Machine dial-in position for a medium-roast-equivalent bean (u), posterior mean and variance. */
    meanU: number;
    varU: number;
    /** Bag-to-bag sd of the dial-in position (u). */
    bagSdU: number;
    /** Learned per-roast corrections to the hand-set roast offsets (u). */
    roastAdjU: Partial<Record<RoastLevel, number>>;
  };
  /** s, clamped to the machine window. */
  preferredTime: number;
  preferenceWeight: number;
  /** secondaryAdjustment.value when these were learned (null if the machine has none). */
  secondaryValue: number | null;
  bagCount: number;
  shotCount: number;
  /** Bags that carried slope information (≥ 2 distinct settings). */
  slopeBags: number;
}

export type EngineHistory = LearnedParams | readonly PastBag[] | null | undefined;

export type PredictionStatus = 'start' | 'dialed' | 'fast' | 'slow' | 'taste';

export interface Prediction extends PredictionResult {
  status: PredictionStatus;
  /** Unsnapped recommendation in machine units (may lie outside the scale). */
  exactSetting: number;
  /** s; what the next shot aims for (preference ± taste). */
  targetTime: number;
  /** s per resolution step near the target time. */
  secondsPerStep: number;
  /** Shots of this bag that informed the fit. */
  shotsUsed: number;
}

// ---------------------------------------------------------------------------
// Context

interface Ctx {
  m: MachineInput;
  o: EngineOptions;
  tMin: number;
  tMax: number;
  /** y units per second near the reference time. */
  secToY: number;
  y(t: number): number;
  t(y: number): number;
  bMin: number;
  bMax: number;
}

const withDefaults = (opts: EngineOptionsInput): EngineOptions => ({
  ...ENGINE_DEFAULTS,
  ...opts,
});
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;

function context(m: MachineInput, o: EngineOptions): Ctx {
  const tMin = m.targetTimeMin;
  const tMax = m.targetTimeMax;
  const tRef = (tMin + tMax) / 2;
  const log = o.form === 'log';
  const floor = 0.5;
  const secToY = log ? 1 / Math.max(tRef - o.delta, 1) : 1;
  return {
    m,
    o,
    tMin,
    tMax,
    secToY,
    y: log ? (t) => Math.log(Math.max(t - o.delta, floor)) : (t) => t,
    t: log ? (y) => o.delta + Math.exp(y) : (y) => y,
    bMin: o.minSlopeSecPerScale * secToY,
    bMax: o.maxSlopeSecPerScale * secToY,
  };
}

/** Legacy normalisation of a shot's time to dose × ratio grams. */
export function normalisedShotTime(shot: ShotInput, ratio: number, flowDelay = 6): number | null {
  const time = shot.timeS;
  const out = shot.yieldG;
  if (!(typeof time === 'number' && time > 0) || !(typeof out === 'number' && out > 0)) return null;
  const targetYield = shot.doseG * ratio;
  const delay = Math.min(flowDelay, time * 0.5);
  return delay + (time - delay) * (targetYield / out);
}

/**
 * Time used by the v1.1 engine: t36 when the yield was logged, else the raw time with the
 * yield assumed to be dose × ratio (`yieldAssumed`). null when the time is missing.
 */
export function engineShotTime(
  shot: ShotInput,
  ratio: number,
  flowDelay = 6,
): { t: number; yieldAssumed: boolean } | null {
  const time = shot.timeS;
  if (!(typeof time === 'number' && time > 0 && Number.isFinite(time))) return null;
  const out = shot.yieldG;
  if (typeof out === 'number' && out > 0) {
    const t = normalisedShotTime(shot, ratio, flowDelay);
    return t === null ? null : { t, yieldAssumed: false };
  }
  return { t: time, yieldAssumed: true };
}

interface Point {
  index: number;
  setting: number;
  u: number;
  t: number;
  y: number;
  w: number;
  signal: ShotSignal;
  yieldAssumed: boolean;
}

function toPoints(ctx: Ctx, shots: readonly ShotInput[]): Point[] {
  const pts: Point[] = [];
  const window = { min: ctx.tMin, max: ctx.tMax };
  shots.forEach((s, index) => {
    const setting = Number(s.grindSetting);
    const st = engineShotTime(s, ctx.m.defaultRatio, ctx.o.flowDelay);
    if (st === null || !Number.isFinite(setting)) return;
    const t = st.t;
    const signal = interpretFeedback(s, t, window, ctx.o.feedback);
    const w0 = signal.channeled && ctx.o.skipChanneled ? 0 : signal.weight;
    const w = st.yieldAssumed ? w0 * ctx.o.noYieldWeight : w0;
    pts.push({
      index,
      setting,
      u: toU(ctx.m, setting),
      t,
      y: ctx.y(t),
      w,
      signal,
      yieldAssumed: st.yieldAssumed,
    });
  });
  return pts;
}

// ---------------------------------------------------------------------------
// Learning from past bags (machine level)

interface BatchFit {
  /** [a0, b, d] posterior mean and covariance. */
  mean: number[];
  cov: Mat;
  /** Data-only marginal information about b (Schur complement), or null if none. */
  slopeInfo: { prec: number; mean: number } | null;
  driftInfo: { prec: number; mean: number } | null;
  ssr: number;
  dof: number;
}

function batchFit(
  pts: readonly Point[],
  bPrior: { mean: number; var: number },
  dPrior: { mean: number; var: number },
  sigma2: number,
  noiseMult: number,
  robustC: number,
): BatchFit | null {
  const live = pts.filter((p) => p.w > 0);
  if (!live.length) return null;
  let rw = live.map(() => 1);
  let result: BatchFit | null = null;
  const s2 = sigma2 * noiseMult ** 2;
  for (let pass = 0; pass < 2; pass++) {
    const A: Mat = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const c = [0, 0, 0];
    let wsum = 0;
    live.forEach((p, i) => {
      const w = (p.w * rw[i]!) / s2;
      wsum += p.w * rw[i]!;
      const h = [1, -p.u, p.index];
      for (let r = 0; r < 3; r++) {
        c[r]! += w * h[r]! * p.y;
        for (let k = 0; k < 3; k++) A[r]![k]! += w * h[r]! * h[k]!;
      }
    });
    // Data-only information about b (and d), integrating out the others.
    const Ad = A.map((r) => [...r]);
    Ad[2]![2]! += 1 / dPrior.var;
    const cd = [...c];
    cd[2]! += dPrior.mean / dPrior.var;
    const slopeInfo = schur(Ad, cd, 1);
    // Posterior with both priors.
    const Ap = Ad.map((r) => [...r]);
    Ap[1]![1]! += 1 / bPrior.var;
    const cp = [...cd];
    cp[1]! += bPrior.mean / bPrior.var;
    const cov = inverse(Ap);
    const mean = cov ? solve(Ap, cp) : null;
    if (!cov || !mean) return result;
    const Ab = A.map((r) => [...r]);
    Ab[1]![1]! += 1 / bPrior.var;
    const cb = [...c];
    cb[1]! += bPrior.mean / bPrior.var;
    const driftInfo = schur(Ab, cb, 2);
    let ssr = 0;
    const resid = live.map((p) => p.y - (mean[0]! - mean[1]! * p.u + mean[2]! * p.index));
    live.forEach((p, i) => (ssr += p.w * rw[i]! * resid[i]! ** 2));
    result = {
      mean,
      cov,
      slopeInfo,
      driftInfo,
      ssr: ssr / noiseMult ** 2,
      dof: Math.max(0, wsum - 2),
    };
    if (pass === 0) {
      const sd = Math.sqrt(s2);
      rw = resid.map((r) => (Math.abs(r) <= robustC * sd ? 1 : (robustC * sd) / Math.abs(r)));
    }
  }
  return result;
}

/** Marginal information about parameter j from a precision system (A, c), integrating out the rest. */
function schur(A: Mat, c: readonly number[], j: number): { prec: number; mean: number } | null {
  const rest = [0, 1, 2].filter((i) => i !== j);
  const Arr = rest.map((r) => rest.map((k) => A[r]![k]!));
  const inv = inverse(Arr);
  if (!inv) return null;
  const Ajr = rest.map((k) => A[j]![k]!);
  const cr = rest.map((r) => c[r]!);
  let prec = A[j]![j]!;
  let num = c[j]!;
  for (let p = 0; p < rest.length; p++)
    for (let q = 0; q < rest.length; q++) {
      prec -= Ajr[p]! * inv[p]![q]! * Ajr[q]!;
      num -= Ajr[p]! * inv[p]![q]! * cr[q]!;
    }
  return prec > 1e-9 ? { prec, mean: num / prec } : null;
}

function preferenceFrom(ctx: Ctx, signals: Iterable<ShotSignal>): { time: number; weight: number } {
  const mid = (ctx.tMin + ctx.tMax) / 2;
  const n0 = ctx.o.preferencePriorShots;
  let num = n0 * mid;
  let den = n0;
  for (const s of signals)
    if (s.preference && s.preference.weight > 0) {
      num += s.preference.weight * s.preference.time;
      den += s.preference.weight;
    }
  return { time: clamp(num / den, ctx.tMin, ctx.tMax), weight: den - n0 };
}

function bagAsOf(bag: { shots: readonly ShotInput[] }, fallback?: string | null): string | null {
  return bag.shots.find((s) => s.pulledAt)?.pulledAt ?? fallback ?? null;
}

/**
 * Learn per-machine parameters from past bags (chronological, oldest first) on this machine.
 * Recompute whenever shots change; the result is what `Machine.learnedParams` stores.
 */
export function learnMachine(
  machine: MachineInput,
  bags: readonly PastBag[],
  opts?: EngineOptionsInput,
): LearnedParams {
  const o = withDefaults(opts);
  const ctx = context(machine, o);
  const secondaryNow = machine.secondaryAdjustment?.value ?? null;

  const b0 = o.slopeSecPerScale * ctx.secToY;
  const tau2 = (o.bagSlopeRelSd * b0) ** 2;
  const sigma0 = o.noiseSdSec * ctx.secToY;
  const d0 = o.driftSecPerShot * ctx.secToY;
  const dVar = (o.driftSdSec * ctx.secToY) ** 2;

  const prepared = bags.map((bag, j) => {
    const pts = toPoints(ctx, bag.shots);
    const fp = beanPrior(bag.bean, bagAsOf(bag, o.asOf));
    const age = bags.length - 1 - j;
    return { bag, pts, fp, lw: o.forgetting ** age };
  });
  const used = prepared.filter((p) => p.pts.some((q) => q.w > 0));
  const pref = preferenceFrom(
    ctx,
    prepared.flatMap((p) => p.pts.map((q) => q.signal)),
  );
  const yPref = ctx.y(pref.time);

  let slope = { mean: b0, var: (o.slopeRelSd * b0) ** 2 };
  let sigma2 = sigma0 ** 2;
  let drift = d0;
  let slopeBags = 0;
  let fits: Array<BatchFit | null> = [];

  for (let iter = 0; iter < 2; iter++) {
    let prec = 1 / (o.slopeRelSd * b0) ** 2;
    let num = b0 * prec;
    slopeBags = 0;
    for (const p of used) {
      const f = batchFit(
        p.pts,
        { mean: slope.mean, var: slope.var + tau2 },
        { mean: drift, var: dVar },
        sigma2,
        p.fp.noiseMult,
        o.robustC,
      );
      if (!f?.slopeInfo) continue;
      const v = 1 / f.slopeInfo.prec + tau2;
      prec += p.lw / v;
      num += (p.lw * f.slopeInfo.mean) / v;
      slopeBags++;
    }
    slope = { mean: clamp(num / prec, ctx.bMin, ctx.bMax), var: 1 / prec };

    fits = used.map((p) =>
      batchFit(
        p.pts,
        { mean: slope.mean, var: slope.var + tau2 },
        { mean: drift, var: dVar },
        sigma2,
        p.fp.noiseMult,
        o.robustC,
      ),
    );
    if (o.learnNoise) {
      let ssr = 0;
      let dof = 0;
      for (const f of fits) if (f) ((ssr += f.ssr), (dof += f.dof));
      sigma2 = (o.noisePriorShots * sigma0 ** 2 + ssr) / (o.noisePriorShots + dof);
    }
    // Pooled drift: prior with a pooled sd of the drift prior, plus each bag's data information.
    let dPrec = 1 / dVar;
    let dNum = d0 / dVar;
    for (const f of fits)
      if (f?.driftInfo) {
        dPrec += f.driftInfo.prec;
        dNum += f.driftInfo.prec * f.driftInfo.mean;
      }
    drift = dNum / dPrec;
  }

  // Dial-in position of each bag at its first shot, in medium-equivalent u at the current secondary setting.
  const resid: Array<{ r: number; lw: number; roast: RoastLevel | null }> = [];
  used.forEach((p, i) => {
    const f = fits[i];
    if (!f) return;
    const b = clamp(f.mean[1]!, ctx.bMin, ctx.bMax);
    let u = (f.mean[0]! - yPref) / b;
    if (!Number.isFinite(u)) return;
    u = clamp(u, -0.5, 1.5);
    const sec = p.bag.secondaryValue;
    const secShift = sec != null && secondaryNow != null ? (sec - secondaryNow) * o.secondaryShiftU : 0;
    resid.push({ r: u + secShift - p.fp.meanU, lw: p.lw, roast: p.fp.roast });
  });

  const muPriorVar = o.startMachineSdU ** 2;
  let bagVar = o.startBagSdU ** 2;
  let mu = { mean: o.startU, var: muPriorVar };
  for (let iter = 0; iter < 2; iter++) {
    let prec = 1 / muPriorVar;
    let num = o.startU / muPriorVar;
    for (const x of resid) {
      prec += x.lw / bagVar;
      num += (x.lw * x.r) / bagVar;
    }
    mu = { mean: num / prec, var: 1 / prec };
    let ss = 0;
    let n = 0;
    for (const x of resid) {
      ss += x.lw * (x.r - mu.mean) ** 2;
      n += x.lw;
    }
    const n0 = o.startBagSdPriorBags;
    bagVar = (n0 * o.startBagSdU ** 2 + ss) / (n0 + Math.max(0, n - 1));
  }
  const roastAdjU: Partial<Record<RoastLevel, number>> = {};
  const byRoast = new Map<RoastLevel, { s: number; n: number }>();
  for (const x of resid) {
    if (!x.roast) continue;
    const e = byRoast.get(x.roast) ?? { s: 0, n: 0 };
    e.s += x.lw * (x.r - mu.mean);
    e.n += x.lw;
    byRoast.set(x.roast, e);
  }
  for (const [roast, e] of byRoast) roastAdjU[roast] = e.s / (e.n + o.roastPriorBags);

  return {
    version: 1,
    model: 'beanz-v1.1',
    form: o.form,
    delta: o.delta,
    slope,
    noiseSd: Math.sqrt(sigma2),
    driftPerShot: drift,
    start: {
      meanU: mu.mean,
      varU: mu.var,
      bagSdU: Math.sqrt(bagVar),
      roastAdjU,
    },
    preferredTime: pref.time,
    preferenceWeight: pref.weight,
    secondaryValue: secondaryNow,
    bagCount: bags.length,
    shotCount: prepared.reduce((s, p) => s + p.pts.length, 0),
    slopeBags,
  };
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validate stored learnedParams. Returns null if missing, from another version/form, or malformed (→ recompute). */
export function parseLearnedParams(raw: unknown, opts?: EngineOptionsInput): LearnedParams | null {
  const o = withDefaults(opts);
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<LearnedParams>;
  if (p.version !== 1 || p.model !== 'beanz-v1.1' || p.form !== o.form || p.delta !== o.delta) return null;
  const s = p.start;
  if (!p.slope || !isNum(p.slope.mean) || !isNum(p.slope.var) || !(p.slope.mean > 0) || !(p.slope.var > 0)) return null;
  if (!isNum(p.noiseSd) || !(p.noiseSd > 0) || !isNum(p.driftPerShot) || !isNum(p.preferredTime)) return null;
  if (!s || !isNum(s.meanU) || !isNum(s.varU) || !isNum(s.bagSdU) || !s.roastAdjU || typeof s.roastAdjU !== 'object')
    return null;
  if (!Object.values(s.roastAdjU).every(isNum)) return null;
  return {
    version: 1,
    model: 'beanz-v1.1',
    form: p.form,
    delta: p.delta,
    slope: { mean: p.slope.mean, var: p.slope.var },
    noiseSd: p.noiseSd,
    driftPerShot: p.driftPerShot,
    start: {
      meanU: s.meanU,
      varU: s.varU,
      bagSdU: s.bagSdU,
      roastAdjU: { ...s.roastAdjU },
    },
    preferredTime: p.preferredTime,
    preferenceWeight: isNum(p.preferenceWeight) ? p.preferenceWeight : 0,
    secondaryValue: isNum(p.secondaryValue) ? p.secondaryValue : null,
    bagCount: isNum(p.bagCount) ? p.bagCount : 0,
    shotCount: isNum(p.shotCount) ? p.shotCount : 0,
    slopeBags: isNum(p.slopeBags) ? p.slopeBags : 0,
  };
}

/** Resolve history: past bags → learn; LearnedParams → validate; nothing → machine.learnedParams → defaults. */
export function resolveLearned(
  machine: MachineInput,
  history: EngineHistory,
  opts?: EngineOptionsInput,
): LearnedParams {
  if (Array.isArray(history)) return learnMachine(machine, history as readonly PastBag[], opts);
  const stored = parseLearnedParams(history ?? machine.learnedParams, opts);
  return stored ?? learnMachine(machine, [], opts);
}

// ---------------------------------------------------------------------------
// Prediction for the current bag

interface State {
  a: number;
  b: number;
  paa: number;
  pab: number;
  pbb: number;
  index: number;
}

interface StartPrior {
  meanU: number;
  varU: number;
  fp: FeaturePrior;
  secondaryChanged: boolean;
}

function startPrior(
  ctx: Ctx,
  L: LearnedParams,
  bean: BeanFeatures | null | undefined,
  asOf: string | null,
): StartPrior {
  const fp = beanPrior(bean, asOf);
  const adj = fp.roast ? (L.start.roastAdjU[fp.roast] ?? 0) : 0;
  const now = ctx.m.secondaryAdjustment?.value ?? null;
  const changed = now != null && L.secondaryValue != null && now !== L.secondaryValue;
  const secShift = changed ? (L.secondaryValue! - now!) * ctx.o.secondaryShiftU : 0;
  return {
    meanU: L.start.meanU + fp.meanU + adj + secShift,
    varU: L.start.varU + L.start.bagSdU ** 2 + fp.varU + (changed ? ctx.o.secondaryShiftU ** 2 : 0),
    fp,
    secondaryChanged: changed,
  };
}

function priorState(ctx: Ctx, L: LearnedParams, sp: StartPrior, yTarget: number): State {
  const tau2 = (ctx.o.bagSlopeRelSd * L.slope.mean) ** 2;
  const bm = L.slope.mean;
  const bv = L.slope.var + tau2;
  const mu = sp.meanU;
  const vu = sp.varU;
  return {
    a: yTarget + bm * mu,
    b: bm,
    paa: bv * (mu * mu + vu) + bm * bm * vu,
    pab: mu * bv,
    pbb: bv,
    index: 0,
  };
}

function advance(s: State, L: LearnedParams, q: number, to: number): State {
  const steps = Math.max(0, to - s.index);
  if (!steps) return s;
  return {
    ...s,
    a: s.a + L.driftPerShot * steps,
    paa: s.paa + q * steps,
    index: to,
  };
}

/**
 * Joint robust fit of this bag's shots for the state at shot index `at` (the next shot).
 * Earlier shots are shifted by the expected drift and get extra variance q per shot of age
 * (the intercept random walk), so newer shots count more. Huber IRLS on the joint fit, so an
 * outlier is judged against all shots rather than whichever came first.
 */
function fitBagState(
  s0: State,
  L: LearnedParams,
  pts: readonly Point[],
  at: number,
  R: number,
  q: number,
  c: number,
  bounds: [number, number],
): State {
  const prior = advance(s0, L, q, at);
  const det0 = prior.paa * prior.pbb - prior.pab * prior.pab;
  const i00 = prior.pbb / det0;
  const i01 = -prior.pab / det0;
  const i11 = prior.paa / det0;
  const live = pts.filter((p) => p.w > 0);
  let rw = live.map(() => 1);
  let st = prior;
  for (let pass = 0; pass < 3; pass++) {
    let A00 = i00,
      A01 = i01,
      A11 = i11;
    let c0 = i00 * prior.a + i01 * prior.b;
    let c1 = i01 * prior.a + i11 * prior.b;
    const vs: number[] = [];
    live.forEach((p, i) => {
      const v = R / p.w + q * (at - p.index);
      vs.push(v);
      const w = rw[i]! / v;
      const yAdj = p.y + L.driftPerShot * (at - p.index); // shift to index `at`
      // h = [1, −u]
      A00 += w;
      A01 -= w * p.u;
      A11 += w * p.u * p.u;
      c0 += w * yAdj;
      c1 -= w * p.u * yAdj;
    });
    const det = A00 * A11 - A01 * A01;
    if (!(det > 0)) return st;
    let a = (A11 * c0 - A01 * c1) / det;
    let b = (A00 * c1 - A01 * c0) / det;
    st = { a, b, paa: A11 / det, pab: -A01 / det, pbb: A00 / det, index: at };
    if (b < bounds[0] || b > bounds[1]) {
      // Sensitivity is physically positive and bounded. When the data push it out (one far-off shot
      // explained by a wrong-signed slope), keep the machine slope and put the miss in the intercept.
      b = clamp(prior.b, bounds[0], bounds[1]);
      a = (c0 - A01 * b) / A00;
      st = { a, b, paa: 1 / A00, pab: 0, pbb: (0.25 * b) ** 2, index: at };
    }
    if (pass < 2) {
      rw = live.map((p, i) => {
        const r = Math.abs(p.y + L.driftPerShot * (at - p.index) - (a - b * p.u));
        const lim = c * Math.sqrt(vs[i]!);
        return r <= lim ? 1 : lim / r;
      });
    }
  }
  return st;
}

function inWindowProb(ctx: Ctx, s: State, u: number, R: number): { mean: number; p: number } {
  const mean = s.a - s.b * u;
  const sd = Math.sqrt(Math.max(1e-12, s.paa - 2 * u * s.pab + u * u * s.pbb + R));
  const p = normalCdf((ctx.y(ctx.tMax) - mean) / sd) - normalCdf((ctx.y(ctx.tMin) - mean) / sd);
  return { mean, p: clamp(p, 0, 1) };
}

/** s per resolution step at time t. */
function secondsPerStep(ctx: Ctx, b: number, t: number): number {
  const du = resolution(ctx.m) / span(ctx.m);
  const dydu = b * du;
  return ctx.o.form === 'log' ? dydu * Math.max(t - ctx.o.delta, 0.5) : dydu;
}

function rangeFor(ctx: Ctx, s: State, yT: number, setting: number): [number, number] {
  const b = clamp(s.b, ctx.bMin, ctx.bMax);
  const uStar = (s.a - yT) / b;
  const g0 = 1 / b;
  const g1 = -(s.a - yT) / (b * b);
  const v = Math.max(0, g0 * g0 * s.paa + 2 * g0 * g1 * s.pab + g1 * g1 * s.pbb);
  const half = ctx.o.rangeZ * Math.sqrt(v);
  const lo = fromU(ctx.m, uStar - half);
  const hi = fromU(ctx.m, uStar + half);
  return [snapDown(ctx.m, Math.min(lo, setting)), snapUp(ctx.m, Math.max(hi, setting))];
}

const fmt = (x: number) => String(round2(x));

function sensitivityReason(ctx: Ctx, L: LearnedParams, sps: number): string {
  const unit = ctx.m.stepped ? 'step' : `${fmt(resolution(ctx.m))} of the dial`;
  const src =
    L.slopeBags > 0
      ? `learned from ${L.slopeBags} bag${L.slopeBags === 1 ? '' : 's'} on this machine`
      : 'starting estimate';
  return `About ${round1(sps)} s per ${unit} near the target (${src})`;
}

/**
 * Recommend the next grind setting for a bag on a machine.
 *
 * @param machine   scale, recipe and window (a contract `Machine` works; `BARISTA_EXPRESS` is the default preset)
 * @param bagShots  this bag's shots, chronological (empty → starting recommendation)
 * @param history   past bags on this machine (oldest first), or stored LearnedParams, or null (→ machine.learnedParams)
 * @param bean      bean features for the starting prior
 */
export function predict(
  machine: MachineInput,
  bagShots: readonly ShotInput[],
  history?: EngineHistory,
  bean?: BeanFeatures | null,
  opts?: EngineOptionsInput,
): Prediction {
  const o = withDefaults(opts);
  const ctx = context(machine, o);
  const L = resolveLearned(machine, history, o);
  const asOf = bagAsOf({ shots: bagShots }, o.asOf);
  const sp = startPrior(ctx, L, bean, asOf);
  const R = (L.noiseSd * sp.fp.noiseMult) ** 2;
  const q = (o.processSdSec * ctx.secToY) ** 2;
  const pts = toPoints(ctx, bagShots);
  const reasons: string[] = [];

  if (!pts.length) {
    const target = L.preferredTime;
    const yT = ctx.y(target);
    const state = priorState(ctx, L, sp, yT);
    const exact = fromU(machine, sp.meanU);
    const setting = snapSetting(machine, exact);
    const { mean, p } = inWindowProb(ctx, state, toU(machine, setting), R);
    if (L.bagCount > 0) {
      reasons.push(
        `Your ${L.bagCount} previous bag${L.bagCount === 1 ? '' : 's'} on this machine dialled in near ${fmt(fromU(machine, L.start.meanU))} (medium-roast equivalent)`,
      );
    } else
      reasons.push(
        `No history yet: the usual starting point on this grinder is about ${fmt(snapSetting(machine, fromU(machine, L.start.meanU)))}`,
      );
    reasons.push(...sp.fp.reasons);
    if (sp.secondaryChanged)
      reasons.push(`${machine.secondaryAdjustment!.name} moved since your last bags, so the start is less certain`);
    return {
      setting,
      range: rangeFor(ctx, state, yT, setting),
      confidence: round2(p),
      expectedTime: Math.max(0.1, round1(ctx.t(mean))),
      reasons,
      status: 'start',
      exactSetting: round2(exact),
      targetTime: round1(target),
      secondsPerStep: round1(secondsPerStep(ctx, state.b, target)),
      shotsUsed: 0,
    };
  }

  // Filter this bag's shots.
  let state = fitBagState(priorState(ctx, L, sp, ctx.y(L.preferredTime)), L, pts, bagShots.length, R, q, o.robustC, [
    ctx.bMin,
    ctx.bMax,
  ]);
  const last = pts[pts.length - 1]!;
  state = { ...state, b: clamp(state.b, ctx.bMin, ctx.bMax) };

  const sig = last.signal;
  const target = clamp(L.preferredTime + sig.targetShift, ctx.tMin, ctx.tMax);
  const yT = ctx.y(target);
  const uExact = (state.a - yT) / state.b;
  const exact = fromU(machine, uExact);
  const capped = o.maxStepU > 0 ? fromU(machine, clamp(uExact, last.u - o.maxStepU, last.u + o.maxStepU)) : exact;
  const snapped = snapSetting(machine, capped);

  const lastInWindow = last.t >= ctx.tMin && last.t <= ctx.tMax;
  const predAtLast = ctx.t(state.a - state.b * last.u);
  const tasteOk = sig.tasteOk !== false;
  const keep = o.dialedFromModel
    ? lastInWindow && tasteOk && !sig.channeled && predAtLast >= ctx.tMin && predAtLast <= ctx.tMax
    : lastInWindow && tasteOk;
  let setting = keep ? snapSetting(machine, last.setting) : snapped;
  let unstuck = false;
  if (!keep && o.unstick && setting === snapSetting(machine, last.setting)) {
    const same = pts.filter((p) => p.setting === last.setting && !p.signal.channeled && p.w > 0).slice(-2);
    const side = (p: Point) => (p.t > ctx.tMax ? 1 : p.t < ctx.tMin ? -1 : 0);
    if (same.length === 2 && side(same[0]!) !== 0 && side(same[0]!) === side(same[1]!)) {
      const moved = snapSetting(machine, last.setting + side(same[1]!) * resolution(machine));
      if (moved !== setting) ((setting = moved), (unstuck = true));
    }
  }

  let status: PredictionStatus;
  if (keep) status = 'dialed';
  else if (last.t < ctx.tMin) status = 'fast';
  else if (last.t > ctx.tMax) status = 'slow';
  else status = 'taste';

  const diff = round1(last.t - target);
  if (sig.channeled)
    reasons.push(`Last shot was tagged channeling, so its ${round1(last.t)} s counts for little. Check puck prep`);
  if (status === 'dialed')
    reasons.push(`Last shot (${round1(last.t)} s) was in the target window and the model agrees: keep the setting`);
  else if (status === 'fast') reasons.push(`Last shot ran ${Math.abs(diff)} s fast of the ${round1(target)} s target`);
  else if (status === 'slow') reasons.push(`Last shot ran ${diff} s slow of the ${round1(target)} s target`);
  else if (sig.tasteOk === false && sig.targetShift !== 0)
    reasons.push(`Time was in the window; taste moved the target to ${round1(target)} s`);
  else
    reasons.push(
      `Time was in the window, but the model expects ${round1(predAtLast)} s there next: aiming for ${round1(target)} s`,
    );
  if (status !== 'taste' && sig.targetShift !== 0)
    reasons.push(
      `Taste feedback moved the target ${sig.targetShift > 0 ? 'longer' : 'shorter'} by ${Math.abs(round1(sig.targetShift))} s`,
    );
  if (unstuck) reasons.push('Two shots in a row missed on the same side at this setting, so moving one step');
  const sps = secondsPerStep(ctx, state.b, target);
  reasons.push(sensitivityReason(ctx, L, sps));

  const half = resolution(machine) / 2;
  const sec = machine.secondaryAdjustment;
  if (!keep && exact < machine.scaleMin - half) {
    reasons.push(
      sec
        ? `Even the finest setting is predicted to run fast. Move the ${sec.name.toLowerCase()} one step finer, then start again near the middle`
        : 'Even the finest setting is predicted to run fast. Try a slightly higher dose',
    );
  } else if (!keep && exact > machine.scaleMax + half) {
    reasons.push(
      sec
        ? `Even the coarsest setting is predicted to run slow. Move the ${sec.name.toLowerCase()} one step coarser, then start again near the middle`
        : 'Even the coarsest setting is predicted to run slow. Try a slightly lower dose',
    );
  }
  const lastShot = bagShots[last.index]!;
  if (Math.abs(lastShot.doseG - machine.defaultDose) >= 0.5)
    reasons.push(
      `Dose was ${lastShot.doseG} g. Keep it at ${machine.defaultDose} g so grind is the only thing changing`,
    );
  if (typeof lastShot.yieldG === 'number' && Math.abs(lastShot.yieldG - lastShot.doseG * machine.defaultRatio) > 8)
    reasons.push(
      `Stop the shot nearer ${round1(lastShot.doseG * machine.defaultRatio)} g. Estimates get less accurate far from the target yield`,
    );
  const assumed = pts.filter((x) => x.yieldAssumed && x.w > 0).length;
  if (last.yieldAssumed)
    reasons.push(
      `No yield was logged for the last shot, so it is assumed to be ${round1(lastShot.doseG * machine.defaultRatio)} g and its time counts for less. Weigh the yield for a sharper estimate`,
    );
  else if (assumed > 0)
    reasons.push(
      `${assumed} earlier shot${assumed === 1 ? ' has' : 's have'} no yield logged, so ${assumed === 1 ? 'it is' : 'they are'} assumed to hit ${round1(machine.defaultDose * machine.defaultRatio)} g and count${assumed === 1 ? 's' : ''} for less`,
    );
  reasons.push(...sig.notes);

  const { mean, p } = inWindowProb(ctx, state, toU(machine, setting), R);
  return {
    setting,
    range: rangeFor(ctx, state, yT, setting),
    confidence: round2(p),
    expectedTime: Math.max(0.1, round1(ctx.t(mean))),
    reasons,
    status,
    exactSetting: round2(exact),
    targetTime: round1(target),
    secondsPerStep: round1(sps),
    shotsUsed: pts.filter((x) => x.w > 0).length,
  };
}

/** Expected t36 at a setting given this bag's shots (for evaluation: unrounded). */
export function expectedTimeAt(
  machine: MachineInput,
  bagShots: readonly ShotInput[],
  setting: number,
  history?: EngineHistory,
  bean?: BeanFeatures | null,
  opts?: EngineOptionsInput,
): number {
  const o = withDefaults(opts);
  const ctx = context(machine, o);
  const L = resolveLearned(machine, history, o);
  const sp = startPrior(ctx, L, bean, bagAsOf({ shots: bagShots }, o.asOf));
  const R = (L.noiseSd * sp.fp.noiseMult) ** 2;
  const q = (o.processSdSec * ctx.secToY) ** 2;
  const state = fitBagState(
    priorState(ctx, L, sp, ctx.y(L.preferredTime)),
    L,
    toPoints(ctx, bagShots),
    bagShots.length,
    R,
    q,
    o.robustC,
    [ctx.bMin, ctx.bMax],
  );
  return ctx.t(state.a - clamp(state.b, ctx.bMin, ctx.bMax) * toU(machine, setting));
}
