// Faithful TypeScript port of legacy/src/dialin.js (Phase 0).
//
// Behaviour is intentionally identical to the legacy module, including its
// quirks (see docs/MODEL.md, "Known quirks"). test/equivalence.test.ts runs both
// on generated histories and asserts identical outputs. Do not change the
// algorithm here; Phase 1/4 generalise it in new modules.
//
// The model learns at two levels:
//
//   Machine / you  - carried across every bag and refined with every shot:
//     * k: seconds of shot time one grind step removes. Pooled from the
//       within-bag differences of every shot ever logged (each bag gets its own
//       intercept, so different beans don't confuse the slope).
//     * your preferred shot time, from shots you rated "balanced".
//     * where new bags tend to end up on the dial, per roast level.
//
//   This bag of beans - starts fresh with each new bag:
//     * the intercept (how fast these beans run), and a bag-specific k that
//       starts at the machine k and drifts toward what this bag shows.

export interface DialInOptions {
  /** g in */
  dose: number;
  /** out / in; 2 -> 36 g out for 18 g */
  ratio: number;
  /** s */
  timeMin: number;
  /** s */
  timeMax: number;
  /** Seconds from pressing the button to steady flow; only the remainder is scaled by yield. */
  flowDelay: number;
  /** Starting belief for k (seconds per grind step). */
  secondsPerStep: number;
  /** Prior strength on the machine k, in step² units. */
  machinePriorStrength: number;
  /** How much beans can differ from the machine-wide k (precision, step² units). */
  beanVariation: number;
  /** Pseudo-shots at the window midpoint behind the preferred time. */
  preferencePriorShots: number;
  /** s; residuals beyond this get down-weighted (channeling etc.). */
  robustCutoff: number;
  minK: number;
  maxK: number;
  minSetting: number;
  maxSetting: number;
  /** Breville's recommended starting point. */
  defaultStart: number;
  /** s added/removed from the target time for sour/bitter. */
  tasteShift: number;
  /** Shots; newer shots anchor the prediction more (beans age). */
  recencyHalfLife: number;
}

export const DEFAULTS: Readonly<DialInOptions> = Object.freeze({
  dose: 18,
  ratio: 2,
  timeMin: 25,
  timeMax: 30,
  flowDelay: 6,
  secondsPerStep: 3,
  machinePriorStrength: 2,
  beanVariation: 6,
  preferencePriorShots: 3,
  robustCutoff: 4,
  minK: 0.5,
  maxK: 12,
  minSetting: 1,
  maxSetting: 16,
  defaultStart: 5,
  tasteShift: 2,
  recencyHalfLife: 2,
});

/** Legacy taste values. Anything else is carried through untouched (as in the JS). */
export type LegacyTaste = 'sour' | 'bitter' | 'balanced';
export type LegacyRoast = 'light' | 'medium' | 'dark';

/** A shot as the legacy app stores it. */
export interface LegacyShot {
  setting: number;
  /** g in; falls back to options.dose when missing. */
  dose?: number | null;
  /** s */
  time?: number | null;
  /** g out */
  yield?: number | null;
  taste?: LegacyTaste | (string & {}) | null;
}

export interface LegacyBag<S extends LegacyShot = LegacyShot> {
  roast?: LegacyRoast | (string & {}) | null;
  shots?: S[] | null;
}

export interface ShotPoint<S extends LegacyShot = LegacyShot> {
  setting: number;
  /** Normalised time to dose * ratio grams. */
  t: number;
  shot: S;
}

export interface LearnedHistory {
  /** Pooled machine k (s per step). */
  secondsPerStep: number;
  /** Precision of k (step² units); grows with every informative shot. */
  kEvidence: number;
  preferredTime: number;
  balancedCount: number;
  startByRoast: Partial<Record<LegacyRoast, number>>;
  bagCount: number;
  shotCount: number;
}

export type KSource = 'this bag + history' | 'this bag' | 'history' | 'starting guess';

export interface BagFit<S extends LegacyShot = LegacyShot> {
  k: number;
  kSource: KSource;
  anchorSetting: number;
  anchorT: number;
  points: ShotPoint<S>[];
  last: ShotPoint<S>;
}

export interface PredictionLogEntry {
  index: number;
  predicted: number;
  actual: number;
  error: number;
}

export type RecommendationStatus = 'dialed' | 'fast' | 'slow' | 'taste';

export interface Recommendation {
  status: RecommendationStatus;
  setting: number;
  change: number;
  exactSetting: number;
  predictedTime: number;
  lastNormalisedTime: number;
  targetTime: number;
  secondsPerStep: number;
  sensitivitySource: KSource;
  notes: string[];
}

/** History may be partial (e.g. persisted by an older version) or absent. */
export type HistoryInput = Partial<LearnedHistory> | null | undefined;
export type OptionsInput = Partial<DialInOptions> | null | undefined;

const ROAST_OFFSET: Readonly<Record<LegacyRoast, number>> = { light: -1, medium: 0, dark: 1 };
const ROASTS = Object.keys(ROAST_OFFSET) as LegacyRoast[];

/** Own-property lookup (the JS used plain `obj[key]`, which also hit Object.prototype). */
function own<T>(obj: Readonly<Record<string, T>>, key: string | null | undefined): T | undefined {
  return key != null && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const round1 = (x: number): number => Math.round(x * 10) / 10;
const withDefaults = (opts: OptionsInput): DialInOptions => ({ ...DEFAULTS, ...opts });

/** Time the shot would have taken to reach dose * ratio grams, or null if time/yield are missing. */
export function normalisedTime(shot: LegacyShot, opts?: OptionsInput): number | null {
  const o = withDefaults(opts);
  const { time, yield: out } = shot;
  const dose = shot.dose ?? o.dose;
  if (!(typeof time === 'number' && time > 0) || !(typeof out === 'number' && out > 0)) return null;
  const targetYield = dose * o.ratio;
  const delay = Math.min(o.flowDelay, time * 0.5);
  return delay + (time - delay) * (targetYield / out);
}

function toPoints<S extends LegacyShot>(shots: readonly S[], o: DialInOptions): ShotPoint<S>[] {
  const out: ShotPoint<S>[] = [];
  for (const s of shots) {
    const setting = Number(s.setting);
    const t = normalisedTime(s, o);
    if (t !== null && Number.isFinite(setting)) out.push({ setting, t, shot: s });
  }
  return out;
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

interface SlopeSums {
  sxy: number;
  sxx: number;
  ms?: number;
  mt?: number;
  weights: number[];
}

/**
 * Weighted within-bag sums for the slope. Returns sxy (time saved per step,
 * summed) and sxx (spread of settings), after one robust re-weighting pass so a
 * single channeled shot can't drag the slope.
 */
function slopeSums(points: readonly ShotPoint[], kGuess: number, o: DialInOptions): SlopeSums {
  if (points.length < 2) return { sxy: 0, sxx: 0, weights: points.map(() => 1) };
  let weights = points.map(() => 1);
  let sums = { sxy: 0, sxx: 0, ms: 0, mt: 0 };
  for (let pass = 0; pass < 2; pass++) {
    const w = weights;
    const W = w.reduce((a, b) => a + b, 0);
    const ms = points.reduce((a, p, i) => a + w[i]! * p.setting, 0) / W;
    const mt = points.reduce((a, p, i) => a + w[i]! * p.t, 0) / W;
    let sxy = 0;
    let sxx = 0;
    points.forEach((p, i) => {
      sxy -= w[i]! * (p.setting - ms) * (p.t - mt);
      sxx += w[i]! * (p.setting - ms) ** 2;
    });
    sums = { sxy, sxx, ms, mt };
    if (pass === 0) {
      const k = sxx > 0 ? clamp(sxy / sxx, o.minK, o.maxK) : kGuess;
      weights = points.map((p) => {
        const r = Math.abs(p.t - (mt - k * (p.setting - ms)));
        return r <= o.robustCutoff ? 1 : o.robustCutoff / r;
      });
    }
  }
  return { ...sums, weights };
}

/** Did this bag reach a good shot? Returns that shot's setting or null. */
function dialedSetting(points: readonly ShotPoint[], o: DialInOptions): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!;
    const taste = p.shot.taste;
    if (p.t >= o.timeMin && p.t <= o.timeMax && taste !== 'sour' && taste !== 'bitter') {
      return p.setting;
    }
  }
  return null;
}

/**
 * Machine/user-level knowledge learned from previous bags.
 * Pass every bag except the one being dialed in.
 */
export function learnFromHistory(bags: readonly LegacyBag[], opts?: OptionsInput): LearnedHistory {
  const o = withDefaults(opts);
  let sxy = 0;
  let sxx = 0;
  let shotCount = 0;
  const balanced: number[] = [];
  const finals: Record<string, number[]> = { all: [], light: [], medium: [], dark: [] };

  for (const bag of bags) {
    const pts = toPoints(bag.shots ?? [], o);
    shotCount += pts.length;
    const s = slopeSums(pts, o.secondsPerStep, o);
    sxy += s.sxy;
    sxx += s.sxx;
    for (const p of pts) if (p.shot.taste === 'balanced') balanced.push(p.t);
    const final = dialedSetting(pts, o);
    if (final !== null) {
      // Store as a medium-roast equivalent so roasts can share information.
      finals.all!.push(final - (own(ROAST_OFFSET, bag.roast) ?? 0));
      // Legacy quirk kept: a bag whose roast is literally "all" lands in `all` twice.
      own(finals, bag.roast)?.push(final);
    }
  }

  const tau = o.machinePriorStrength;
  const k = clamp((tau * o.secondsPerStep + sxy) / (tau + sxx), o.minK, o.maxK);

  const mid = (o.timeMin + o.timeMax) / 2;
  const n0 = o.preferencePriorShots;
  const preferredTime = clamp(
    (n0 * mid + balanced.reduce((a, b) => a + b, 0)) / (n0 + balanced.length),
    o.timeMin,
    o.timeMax,
  );

  const startByRoast: Partial<Record<LegacyRoast, number>> = {};
  for (const roast of ROASTS) {
    const fr = finals[roast]!;
    if (fr.length) startByRoast[roast] = Math.round(median(fr));
    else if (finals.all!.length) startByRoast[roast] = Math.round(median(finals.all!) + ROAST_OFFSET[roast]);
  }

  return {
    secondsPerStep: k,
    kEvidence: tau + sxx,
    preferredTime,
    balancedCount: balanced.length,
    startByRoast,
    bagCount: bags.length,
    shotCount,
  };
}

/** Suggested first setting for a new bag. */
export function startingSetting(
  roast: LegacyBag['roast'],
  history?: HistoryInput,
  opts?: OptionsInput,
): number {
  const o = withDefaults(opts);
  const learned = history?.startByRoast ? own(history.startByRoast, roast) : undefined;
  const start = learned ?? o.defaultStart + (own(ROAST_OFFSET, roast) ?? 0);
  return clamp(start, o.minSetting, o.maxSetting);
}

/** Target time for the next shot: your learned sweet spot, shifted by taste. */
export function targetTime(taste: LegacyShot['taste'], history?: HistoryInput, opts?: OptionsInput): number {
  const o = withDefaults(opts);
  const base = history?.preferredTime ?? (o.timeMin + o.timeMax) / 2;
  const shift = taste === 'sour' ? o.tasteShift : taste === 'bitter' ? -o.tasteShift : 0;
  return clamp(base + shift, o.timeMin, o.timeMax);
}

/** Fit the current bag: bag-specific k (shrunk to the machine k) and an anchor. */
export function fitBag<S extends LegacyShot>(
  shots: readonly S[],
  history?: HistoryInput,
  opts?: OptionsInput,
): BagFit<S> | null {
  const o = withDefaults(opts);
  const points = toPoints(shots, o);
  const last = points[points.length - 1];
  if (!last) return null;

  const kMachine = history?.secondsPerStep ?? o.secondsPerStep;
  const machinePrecision = history?.kEvidence ?? o.machinePriorStrength;
  // Prior on this bag's k = machine k, with uncertainty from both the machine
  // estimate and genuine bean-to-bean differences.
  const tauBag = 1 / (1 / machinePrecision + 1 / o.beanVariation);
  const s = slopeSums(points, kMachine, o);
  const k = clamp((tauBag * kMachine + s.sxy) / (tauBag + s.sxx), o.minK, o.maxK);

  // Anchor: project each shot along the line to the latest setting, then average
  // with recency and robustness weights.
  let wsum = 0;
  let anchorT = 0;
  points.forEach((p, i) => {
    const age = points.length - 1 - i;
    const w = 0.5 ** (age / o.recencyHalfLife) * s.weights[i]!;
    anchorT += w * (p.t - k * (last.setting - p.setting));
    wsum += w;
  });
  anchorT /= wsum;

  return {
    k,
    kSource:
      s.sxx > 0
        ? history?.shotCount
          ? 'this bag + history'
          : 'this bag'
        : history?.shotCount
          ? 'history'
          : 'starting guess',
    anchorSetting: last.setting,
    anchorT,
    points,
    last,
  };
}

/** Predicted time-to-target-yield at a given setting. */
export function predictTime(fit: Pick<BagFit, 'anchorT' | 'k' | 'anchorSetting'>, setting: number): number {
  return fit.anchorT - fit.k * (setting - fit.anchorSetting);
}

/**
 * For each shot after the first in a bag, what the model would have predicted
 * before seeing it. This shows how much more accurate the model gets.
 */
export function predictionLog(
  shots: readonly LegacyShot[],
  history?: HistoryInput,
  opts?: OptionsInput,
): PredictionLogEntry[] {
  const o = withDefaults(opts);
  const log: PredictionLogEntry[] = [];
  for (let i = 1; i < shots.length; i++) {
    const actual = normalisedTime(shots[i]!, o);
    const fit = fitBag(shots.slice(0, i), history, o);
    if (actual === null || !fit) continue;
    const predicted = predictTime(fit, Number(shots[i]!.setting));
    log.push({ index: i, predicted: round1(predicted), actual: round1(actual), error: round1(actual - predicted) });
  }
  return log;
}

/**
 * Recommend the next grind setting for a bag.
 * @param shots chronological shots of this bag
 * @param history result of learnFromHistory() over the other bags (optional)
 */
export function recommend(
  shots: readonly LegacyShot[],
  history?: HistoryInput,
  opts?: OptionsInput,
): Recommendation | null {
  const o = withDefaults(opts);
  const fit = fitBag(shots, history, o);
  if (!fit) return null;

  const { last, k } = fit;
  const target = targetTime(last.shot.taste, history, o);
  const exact = fit.anchorSetting + (fit.anchorT - target) / k;
  const rounded = Math.round(exact);
  const setting = clamp(rounded, o.minSetting, o.maxSetting);

  const notes: string[] = [];
  const dose = last.shot.dose ?? o.dose;
  const inWindow = last.t >= o.timeMin && last.t <= o.timeMax;
  const tasteOk = !last.shot.taste || last.shot.taste === 'balanced';

  let status: RecommendationStatus;
  if (inWindow && tasteOk) status = 'dialed';
  else if (last.t < o.timeMin) status = 'fast';
  else if (last.t > o.timeMax) status = 'slow';
  else status = 'taste';

  // time and yield are > 0 here: toPoints only keeps shots with a normalised time.
  const lastTime = last.shot.time as number;
  const lastYield = last.shot.yield as number;

  if (Math.abs(dose - o.dose) >= 0.5) {
    notes.push(`Dose was ${dose} g. Keep it at ${o.dose} g so grind is the only thing changing.`);
  }
  if (rounded < o.minSetting) {
    notes.push('Even the finest outer setting is predicted to run fast. Move the inner burr one step finer, then restart at 5.');
  } else if (rounded > o.maxSetting) {
    notes.push('Even the coarsest outer setting is predicted to run slow. Move the inner burr one step coarser, then restart at 5.');
  }
  if (lastTime < 15 && last.setting <= 3) {
    notes.push('Very fast at a fine setting usually means channeling. Check dose, distribution and tamp.');
  }
  if (Math.abs(lastYield - dose * o.ratio) > 8) {
    notes.push(`Stop the shot nearer ${dose * o.ratio} g. Estimates get less accurate the further you are from target.`);
  }
  if (status === 'dialed' && setting !== last.setting) {
    notes.push('Within target, so the setting stays put. Change it only if the taste is off.');
  }

  const finalSetting = status === 'dialed' ? last.setting : setting;
  return {
    status,
    setting: finalSetting,
    change: finalSetting - last.setting,
    exactSetting: round1(exact),
    predictedTime: round1(status === 'dialed' ? last.t : predictTime(fit, finalSetting)),
    lastNormalisedTime: round1(last.t),
    targetTime: round1(target),
    secondsPerStep: round1(k),
    sensitivitySource: fit.kSource,
    notes,
  };
}
