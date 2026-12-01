// Seeded, deterministic synthetic shot simulator for offline evaluation.
//
// World model (assumptions and sources in docs/MODEL.md, "Simulator"):
//   t36(setting, shot j) = a_bag - aging * j - k_bag * setting  + noise (+ channeling)
//   k_bag  = k_machine * exp(N(0, bagKLogSd))              grinder sensitivity
//   a_bag  = pref + k_bag * s*  where s* ~ N(roast mean + machine offset, sd) is the
//            bag's ideal setting
// A simulated user starts each bag at the model's starting setting and then always
// pulls the recommended setting. Each user runs several bags in sequence, so the
// model's cross-bag learning (history) is exercised.

import { createRng, type Rng } from './rng';

export type Roast = 'light' | 'medium' | 'dark';
export type Taste = 'sour' | 'bitter' | 'balanced';

export interface SimShot {
  setting: number;
  dose: number;
  time: number;
  yield: number;
  taste?: Taste;
}

export interface SimBag {
  roast: Roast;
  shots: SimShot[];
}

/** The model surface the simulator drives. The TS port and the legacy JS both satisfy it. */
export interface DialInModel {
  learnFromHistory(bags: readonly SimBag[]): unknown;
  startingSetting(roast: Roast, history: unknown): number;
  recommend(shots: readonly SimShot[], history: unknown): { setting: number; exactSetting: number } | null;
  fitBag(shots: readonly SimShot[], history: unknown): { anchorT: number; k: number; anchorSetting: number } | null;
  predictTime(fit: { anchorT: number; k: number; anchorSetting: number }, setting: number): number;
}

export interface SimConfig {
  seed: number;
  users: number;
  bagsPerUser: number;
  shotsPerBag: number;
  /** Machine k (s per step) ~ U(lo, hi). */
  kRange: [number, number];
  /** Bag-to-bag variation of k (log-normal sd). */
  bagKLogSd: number;
  /** Ideal setting per roast (population mean), bean-to-bean sd, truncated to [lo, hi]. */
  idealMean: Record<Roast, number>;
  idealSd: number;
  /** Per-machine shift of every ideal setting (unit calibration, inner-burr position), steps sd. */
  machineOffsetSd: number;
  idealBounds: [number, number];
  /** Shot-to-shot time noise (s, sd): puck prep, dose, temperature. */
  noiseSd: number;
  /** Probability of a channeled shot and how much faster it runs (s, uniform). */
  channelProb: number;
  channelLoss: [number, number];
  /** Bean aging: seconds faster per shot pulled from the bag. */
  agingPerShot: number;
  /** User's preferred t36 (s) ~ U(lo, hi); tastes balanced within ± tolerance. */
  prefRange: [number, number];
  tasteTolerance: number;
  /** Probability the user records a taste at all. */
  tasteReportProb: number;
  /** Yield sd around dose*ratio (g): the user stops the shot by eye. */
  yieldSd: number;
  dose: number;
  ratio: number;
  flowDelay: number;
  scale: [number, number];
}

export const DEFAULT_SIM: Readonly<SimConfig> = Object.freeze<SimConfig>({
  seed: 1,
  users: 200,
  bagsPerUser: 6,
  shotsPerBag: 10,
  kRange: [2, 5],
  bagKLogSd: 0.15,
  idealMean: { light: 4, medium: 5, dark: 6 },
  idealSd: 1.0,
  machineOffsetSd: 1.5,
  idealBounds: [1.5, 12],
  noiseSd: 1.0,
  channelProb: 0.05,
  channelLoss: [5, 12],
  agingPerShot: 0.2,
  prefRange: [26, 29],
  tasteTolerance: 2.5,
  tasteReportProb: 0.7,
  yieldSd: 1.5,
  dose: 18,
  ratio: 2,
  flowDelay: 6,
  scale: [1, 16],
});

/** Ground truth and model outputs for one shot (leave-future-out: predictions use only earlier shots). */
export interface ShotRecord {
  index: number;
  setting: number;
  /** Model's unrounded recommendation (null for the first shot of a bag). */
  exactSetting: number | null;
  /** Continuous setting that would hit the user's preferred time at this shot, noise-free. */
  idealSetting: number;
  /** Predicted t36 at the pulled setting from earlier shots of this bag (null for shot 1). */
  predictedTime: number | null;
  /** Observed (noisy) normalised time. */
  observedTime: number;
  /** Noise-free time at the pulled setting. */
  trueTime: number;
  channeled: boolean;
}

export interface BagRecord {
  user: number;
  bagIndex: number;
  roast: Roast;
  kTrue: number;
  pref: number;
  shots: ShotRecord[];
}

const ROASTS: readonly Roast[] = ['light', 'medium', 'dark'];

function truncatedNormal(rng: Rng, mean: number, sd: number, [lo, hi]: [number, number]): number {
  for (let i = 0; i < 100; i++) {
    const x = rng.normal(mean, sd);
    if (x >= lo && x <= hi) return x;
  }
  return Math.min(hi, Math.max(lo, mean));
}

export interface SimOptions {
  /** false = the model never sees earlier bags (ablation). Default true. */
  useHistory?: boolean;
}

/** Run the simulation. Deterministic for a given config, model and options. */
export function simulate(model: DialInModel, partial: Partial<SimConfig> = {}, simOpts: SimOptions = {}): BagRecord[] {
  const c: SimConfig = { ...DEFAULT_SIM, ...partial };
  const useHistory = simOpts.useHistory ?? true;
  const rng = createRng(c.seed);
  const records: BagRecord[] = [];
  const targetYield = c.dose * c.ratio;
  const [sMin, sMax] = c.scale;
  const toSetting = (x: number) => Math.min(sMax, Math.max(sMin, Math.round(x)));

  for (let u = 0; u < c.users; u++) {
    const kMachine = rng.uniform(c.kRange[0], c.kRange[1]);
    const pref = rng.uniform(c.prefRange[0], c.prefRange[1]);
    const machineOffset = rng.normal(0, c.machineOffsetSd);
    const pastBags: SimBag[] = [];

    for (let b = 0; b < c.bagsPerUser; b++) {
      const roast = rng.pick(ROASTS);
      const kBag = kMachine * Math.exp(rng.normal(0, c.bagKLogSd));
      const ideal0 = truncatedNormal(rng, c.idealMean[roast] + machineOffset, c.idealSd, c.idealBounds);
      const a0 = pref + kBag * ideal0;
      const history = model.learnFromHistory(useHistory ? pastBags : []);
      const bag: SimBag = { roast, shots: [] };
      const shotRecords: ShotRecord[] = [];

      for (let j = 0; j < c.shotsPerBag; j++) {
        let setting: number;
        let exactSetting: number | null = null;
        let predictedTime: number | null = null;
        if (j === 0) {
          setting = toSetting(model.startingSetting(roast, history));
        } else {
          const rec = model.recommend(bag.shots, history);
          const fit = model.fitBag(bag.shots, history);
          if (!rec || !fit) throw new Error('model returned no recommendation for a non-empty bag');
          setting = toSetting(rec.setting);
          exactSetting = rec.exactSetting;
          predictedTime = model.predictTime(fit, setting);
        }

        const a = a0 - c.agingPerShot * j;
        const trueTime = a - kBag * setting;
        const channeled = rng.bernoulli(c.channelProb);
        let observed = trueTime + rng.normal(0, c.noiseSd);
        if (channeled) observed -= rng.uniform(c.channelLoss[0], c.channelLoss[1]);
        observed = Math.min(90, Math.max(2 * c.flowDelay, observed));

        // The user stops near the target yield; record the raw time that maps back
        // exactly onto `observed` under the legacy yield normalisation.
        const y = Math.max(targetYield * 0.6, targetYield + rng.normal(0, c.yieldSd));
        const time = c.flowDelay + ((observed - c.flowDelay) * y) / targetYield;

        let taste: Taste | undefined;
        if (rng.bernoulli(c.tasteReportProb)) {
          if (channeled || observed < pref - c.tasteTolerance) taste = 'sour';
          else if (observed > pref + c.tasteTolerance) taste = 'bitter';
          else taste = 'balanced';
        }

        const shot: SimShot = { setting, dose: c.dose, time, yield: y };
        if (taste) shot.taste = taste;
        bag.shots.push(shot);
        shotRecords.push({
          index: j,
          setting,
          exactSetting,
          idealSetting: (a - pref) / kBag,
          predictedTime,
          observedTime: observed,
          trueTime,
          channeled,
        });
      }
      pastBags.push(bag);
      records.push({ user: u, bagIndex: b, roast, kTrue: kBag, pref, shots: shotRecords });
    }
  }
  return records;
}
