// The legacy algorithm (src/dialin.ts) with the shot time replaced by a transform y = f(t36).
// Identity transform = the legacy model (tested). Log transform = candidate (b):
// "ln(t − δ) = α − β·setting within the same Bayesian machinery". Everything the legacy
// model expresses in seconds (k prior and bounds, robust cutoff) is scaled by dy/dt at the
// reference time; prior strengths are ratios of precisions and stay as they are.

import {
  DEFAULTS,
  normalisedTime,
  startingSetting,
  targetTime,
  type DialInOptions,
  type LegacyBag,
  type LegacyShot,
  type OptionsInput,
} from '../dialin';

export interface Transform {
  y(t: number): number;
  t(y: number): number;
  /** dy/dt near the reference time (y units per second). */
  perSec: number;
}

export const IDENTITY: Transform = { y: (t) => t, t: (y) => y, perSec: 1 };

export function logTransform(delta = 6, tRef = 27.5): Transform {
  return { y: (t) => Math.log(Math.max(t - delta, 0.5)), t: (y) => delta + Math.exp(y), perSec: 1 / (tRef - delta) };
}

interface Pt {
  setting: number;
  t: number;
  y: number;
  shot: LegacyShot;
}

export interface TLearned {
  secondsPerStep: number; // in y units per step
  kEvidence: number;
  preferredTime: number;
  balancedCount: number;
  startByRoast: Partial<Record<string, number>>;
  bagCount: number;
  shotCount: number;
}

export interface TFit {
  k: number;
  anchorSetting: number;
  anchorY: number;
  last: Pt;
  hasSlope: boolean;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const ROAST_OFFSET: Record<string, number> = { light: -1, medium: 0, dark: 1 };
const own = (k: string | null | undefined) => (k != null && Object.hasOwn(ROAST_OFFSET, k) ? ROAST_OFFSET[k] : undefined);

export function legacyTransformed(tf: Transform, opts?: OptionsInput) {
  const o: DialInOptions = { ...DEFAULTS, ...opts };
  const kPrior = o.secondsPerStep * tf.perSec;
  const minK = o.minK * tf.perSec;
  const maxK = o.maxK * tf.perSec;
  const cutoff = o.robustCutoff * tf.perSec;

  const points = (shots: readonly LegacyShot[]): Pt[] => {
    const out: Pt[] = [];
    for (const s of shots) {
      const setting = Number(s.setting);
      const t = normalisedTime(s, o);
      if (t !== null && Number.isFinite(setting)) out.push({ setting, t, y: tf.y(t), shot: s });
    }
    return out;
  };

  function slopeSums(pts: readonly Pt[], kGuess: number) {
    if (pts.length < 2) return { sxy: 0, sxx: 0, weights: pts.map(() => 1) };
    let weights = pts.map(() => 1);
    let sxy = 0;
    let sxx = 0;
    for (let pass = 0; pass < 2; pass++) {
      const w = weights;
      const W = w.reduce((a, b) => a + b, 0);
      const ms = pts.reduce((a, p, i) => a + w[i]! * p.setting, 0) / W;
      const my = pts.reduce((a, p, i) => a + w[i]! * p.y, 0) / W;
      sxy = 0;
      sxx = 0;
      pts.forEach((p, i) => {
        sxy -= w[i]! * (p.setting - ms) * (p.y - my);
        sxx += w[i]! * (p.setting - ms) ** 2;
      });
      if (pass === 0) {
        const k = sxx > 0 ? clamp(sxy / sxx, minK, maxK) : kGuess;
        weights = pts.map((p) => {
          const r = Math.abs(p.y - (my - k * (p.setting - ms)));
          return r <= cutoff ? 1 : cutoff / r;
        });
      }
    }
    return { sxy, sxx, weights };
  }

  function dialedSetting(pts: readonly Pt[]): number | null {
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i]!;
      if (p.t >= o.timeMin && p.t <= o.timeMax && p.shot.taste !== 'sour' && p.shot.taste !== 'bitter') return p.setting;
    }
    return null;
  }

  function learnFromHistory(bags: readonly LegacyBag[]): TLearned {
    let sxy = 0;
    let sxx = 0;
    let shotCount = 0;
    const balanced: number[] = [];
    const finals: Record<string, number[]> = { all: [], light: [], medium: [], dark: [] };
    for (const bag of bags) {
      const pts = points(bag.shots ?? []);
      shotCount += pts.length;
      const s = slopeSums(pts, kPrior);
      sxy += s.sxy;
      sxx += s.sxx;
      for (const p of pts) if (p.shot.taste === 'balanced') balanced.push(p.t);
      const final = dialedSetting(pts);
      if (final !== null) {
        finals.all!.push(final - (own(bag.roast) ?? 0));
        if (bag.roast != null && Object.hasOwn(finals, bag.roast)) finals[bag.roast]!.push(final);
      }
    }
    const tau = o.machinePriorStrength;
    const mid = (o.timeMin + o.timeMax) / 2;
    const n0 = o.preferencePriorShots;
    const startByRoast: Partial<Record<string, number>> = {};
    for (const roast of ['light', 'medium', 'dark']) {
      const fr = finals[roast]!;
      if (fr.length) startByRoast[roast] = Math.round(median(fr));
      else if (finals.all!.length) startByRoast[roast] = Math.round(median(finals.all!) + ROAST_OFFSET[roast]!);
    }
    return {
      secondsPerStep: clamp((tau * kPrior + sxy) / (tau + sxx), minK, maxK),
      kEvidence: tau + sxx,
      preferredTime: clamp((n0 * mid + balanced.reduce((a, b) => a + b, 0)) / (n0 + balanced.length), o.timeMin, o.timeMax),
      balancedCount: balanced.length,
      startByRoast,
      bagCount: bags.length,
      shotCount,
    };
  }

  function fitBag(shots: readonly LegacyShot[], h?: TLearned | null): TFit | null {
    const pts = points(shots);
    const last = pts[pts.length - 1];
    if (!last) return null;
    const kMachine = h?.secondsPerStep ?? kPrior;
    const machinePrecision = h?.kEvidence ?? o.machinePriorStrength;
    const tauBag = 1 / (1 / machinePrecision + 1 / o.beanVariation);
    const s = slopeSums(pts, kMachine);
    const k = clamp((tauBag * kMachine + s.sxy) / (tauBag + s.sxx), minK, maxK);
    let wsum = 0;
    let anchorY = 0;
    pts.forEach((p, i) => {
      const w = 0.5 ** ((pts.length - 1 - i) / o.recencyHalfLife) * s.weights[i]!;
      anchorY += w * (p.y - k * (last.setting - p.setting));
      wsum += w;
    });
    return { k, anchorSetting: last.setting, anchorY: anchorY / wsum, last, hasSlope: s.sxx > 0 };
  }

  const predictTime = (fit: TFit, setting: number) => tf.t(fit.anchorY - fit.k * (setting - fit.anchorSetting));

  function recommend(shots: readonly LegacyShot[], h?: TLearned | null) {
    const fit = fitBag(shots, h);
    if (!fit) return null;
    const { last, k } = fit;
    const target = targetTime(last.shot.taste, h, o);
    const exact = fit.anchorSetting + (fit.anchorY - tf.y(target)) / k;
    const setting = clamp(Math.round(exact), o.minSetting, o.maxSetting);
    const inWindow = last.t >= o.timeMin && last.t <= o.timeMax;
    const tasteOk = !last.shot.taste || last.shot.taste === 'balanced';
    const dialed = inWindow && tasteOk;
    return { setting: dialed ? last.setting : setting, exactSetting: Math.round(exact * 10) / 10, dialed, k };
  }

  return {
    options: o,
    learnFromHistory,
    fitBag,
    predictTime,
    recommend,
    startingSetting: (roast: LegacyBag['roast'], h?: TLearned | null) => startingSetting(roast, h, o),
  };
}
