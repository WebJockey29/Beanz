// Hand-set bean-feature prior for where a new bag dials in (docs/MODEL.md §3.2,
// revised per docs/research/GRIND_SCIENCE.md §6.1). Offsets are in Barista-Express
// steps (a 15-step scale) and converted to the normalised scale u by / 15.
// Negative = finer. Only roast level has a non-trivial mean; process, decaf and
// freshness are ~0 with wide spread until the user's own data says otherwise
// (Phase 4 learns them by ridge regression on the user's bags).

import type { Bean, RoastLevel } from '../../shared/src/entities';

export interface BeanFeatures extends Partial<Pick<Bean, 'roastLevel' | 'process' | 'altitudeM' | 'roastDate'>> {
  isDecaf?: boolean | null;
  /** Days since roast when the bag is opened / the shot is pulled. Overrides roastDate. */
  daysSinceRoast?: number | null;
  /** Hook (not on the label): beans stored frozen and ground cold act finer (research §6.0 item 7). */
  frozen?: boolean | null;
}

/** Barista-Express steps per full scale: the unit the hand-set offsets are written in. */
export const REFERENCE_STEPS = 15;

interface Effect {
  mean: number;
  sd: number;
}

export const ROAST_EFFECT: Readonly<Record<RoastLevel, Effect>> = Object.freeze({
  light: { mean: -1, sd: 1.5 },
  medium_light: { mean: -0.5, sd: 0.75 },
  medium: { mean: 0, sd: 0 },
  medium_dark: { mean: 0.5, sd: 0.75 },
  dark: { mean: 1, sd: 1.5 },
});
const UNKNOWN_ROAST: Effect = { mean: 0, sd: 1 };

/** Relative CO₂ content (degassing amplitude) by roast, medium = 1 (Smrke 2018: light:medium:dark ≈ 1:2:3.7). */
export const ROAST_CO2: Readonly<Record<RoastLevel, number>> = Object.freeze({
  light: 0.5,
  medium_light: 0.75,
  medium: 1,
  medium_dark: 1.4,
  dark: 1.85,
});
/** Fresh-bean effect: sd (steps) at roast day for a medium roast, and its decay time (days). Sign unknown → mean 0. */
export const FRESH_SD_STEPS = 1.5;
export const FRESH_TAU_DAYS = 14;

export const PROCESS_EFFECT: Readonly<Record<NonNullable<Bean['process']>, Effect>> = Object.freeze({
  washed: { mean: 0, sd: 0.25 },
  natural: { mean: 0.3, sd: 0.5 },
  honey: { mean: 0.15, sd: 0.5 },
  anaerobic: { mean: 0, sd: 0.5 },
  wet_hulled: { mean: 0, sd: 0.5 },
  other: { mean: 0, sd: 0.5 },
});

export interface FeaturePrior {
  /** Offset of the dial-in position, in u (fraction of the scale). */
  meanU: number;
  /** Extra variance of the dial-in position from feature uncertainty (u²). */
  varU: number;
  /** Multiplier on shot noise (fresh beans are more erratic). */
  noiseMult: number;
  roast: RoastLevel | null;
  daysSinceRoast: number | null;
  reasons: string[];
}

/** Whole days between a YYYY-MM-DD roast date and an ISO timestamp (null if either is invalid). */
export function daysSince(roastDate: string | null | undefined, at: string | null | undefined): number | null {
  if (!roastDate || !at) return null;
  const a = Date.parse(`${roastDate}T00:00:00Z`);
  const b = Date.parse(at);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / 86_400_000);
}

const label = (r: RoastLevel) => r.replace('_', '-');

/** Feature prior for a bean. `asOf` (ISO timestamp) is used with `roastDate` when daysSinceRoast is absent. */
export function beanPrior(bean: BeanFeatures | null | undefined, asOf?: string | null): FeaturePrior {
  const b = bean ?? {};
  const effects: Effect[] = [];
  const reasons: string[] = [];
  let noiseMult = 1;
  const roast = b.roastLevel ?? null;
  const r = roast ? ROAST_EFFECT[roast] : UNKNOWN_ROAST;
  effects.push(r);
  if (roast && r.mean !== 0) reasons.push(`${label(roast)} roast usually grinds ${r.mean < 0 ? 'finer' : 'coarser'}`);
  if (b.process) effects.push(PROCESS_EFFECT[b.process]);
  if (b.isDecaf) effects.push({ mean: 0, sd: 1 });
  if (typeof b.altitudeM === 'number' && b.altitudeM > 1500) {
    const per500 = (b.altitudeM - 1500) / 500;
    effects.push({ mean: -0.2 * per500, sd: 0.3 * per500 });
  }
  const days = typeof b.daysSinceRoast === 'number' ? b.daysSinceRoast : daysSince(b.roastDate, asOf);
  if (days !== null) {
    const fresh = FRESH_SD_STEPS * (roast ? ROAST_CO2[roast] : 1) * Math.exp(-Math.max(0, days) / FRESH_TAU_DAYS);
    if (fresh > 0.05) effects.push({ mean: 0, sd: fresh });
    if (days < 7) {
      noiseMult = 1.5;
      reasons.push(`Roasted ${Math.max(0, days)} days ago: very fresh beans run less predictably`);
    } else if (days > 30) {
      effects.push({ mean: -0.5, sd: 0.5 });
      reasons.push(`Roasted ${days} days ago: older beans usually need a finer grind`);
    }
  }
  if (b.frozen) {
    effects.push({ mean: -1, sd: 0.5 });
    reasons.push('Frozen beans usually grind finer');
  }
  const mean = effects.reduce((s, e) => s + e.mean, 0);
  const v = effects.reduce((s, e) => s + e.sd ** 2, 0);
  return {
    meanU: mean / REFERENCE_STEPS,
    varU: v / REFERENCE_STEPS ** 2,
    noiseMult,
    roast,
    daysSinceRoast: days,
    reasons,
  };
}
