// Feedback tags and rating → model signals (docs/MODEL.md §3.3, as adjusted by
// docs/research/GRIND_SCIENCE.md §6.5: taste reports are noisy, so they move the
// *target* by less than the legacy ±2 s and never override the measured time).

import type { FeedbackTag } from '../../shared/src/entities';

export interface FeedbackOptions {
  /** s added to the next target after a sour shot that was not already fast. */
  sourShift: number;
  /** s removed from the next target after a bitter shot that was not already slow. */
  bitterShift: number;
  harshShift: number;
  wateryShift: number;
  /** Largest total target shift from one shot (s). */
  maxShift: number;
  /** Information weight of a shot tagged `channeling` (0 = ignore its time). */
  channelWeight: number;
  /** Weight of a shot whose too_fast / too_slow tag contradicts the measured time. */
  contradictWeight: number;
  /** Preference pseudo-sample weight from a sour/bitter in-window shot (pref nudged by the shift). */
  nudgeWeight: number;
}

export const FEEDBACK_DEFAULTS: Readonly<FeedbackOptions> = Object.freeze({
  sourShift: 1.5,
  bitterShift: 1.5,
  harshShift: 1,
  wateryShift: 1,
  maxShift: 2,
  channelWeight: 0.2,
  contradictWeight: 0.5,
  nudgeWeight: 0.25,
});

export interface FeedbackInput {
  feedbackTags?: readonly FeedbackTag[] | null;
  rating?: number | null;
}

export interface ShotSignal {
  /** Multiplier on how much this shot's time informs the fit (1 = normal). */
  weight: number;
  channeled: boolean;
  /** s to add to the next shot's target time. */
  targetShift: number;
  /** true = the user liked it, false = something was wrong, null = no taste information. */
  tasteOk: boolean | null;
  /** A sample of the user's preferred time (s) with a weight, or null. */
  preference: { time: number; weight: number } | null;
  /** A too_fast / too_slow tag contradicts the measured time. */
  inconsistent: boolean;
  notes: string[];
}

const NEGATIVE: readonly FeedbackTag[] = ['sour', 'bitter', 'harsh', 'watery', 'channeling'];

/**
 * Interpret one shot's tags and rating.
 * @param t36 the shot's time normalised to the target yield (s), or null if unknown
 */
export function interpretFeedback(
  shot: FeedbackInput,
  t36: number | null,
  window: { min: number; max: number },
  opts: Partial<FeedbackOptions> = {},
): ShotSignal {
  const o = { ...FEEDBACK_DEFAULTS, ...opts };
  const tags = new Set(shot.feedbackTags ?? []);
  const rating = typeof shot.rating === 'number' ? shot.rating : null;
  const notes: string[] = [];
  let weight = 1;
  let shift = 0;
  let inconsistent = false;
  const has = (t: FeedbackTag) => tags.has(t);
  const negative = NEGATIVE.some(has);
  const notFast = t36 === null || t36 >= window.min;
  const notSlow = t36 === null || t36 <= window.max;
  let preference: ShotSignal['preference'] = null;

  if (has('sour') && has('bitter')) {
    notes.push('Sour and bitter together usually means uneven extraction. Check distribution and tamp.');
  } else {
    if (has('sour') && notFast) {
      shift += o.sourShift;
      if (t36 !== null) preference = { time: t36 + o.sourShift, weight: o.nudgeWeight };
    }
    if (has('bitter') && notSlow) {
      shift -= o.bitterShift;
      if (t36 !== null) preference = { time: t36 - o.bitterShift, weight: o.nudgeWeight };
    }
  }
  if (has('harsh') && notSlow) {
    shift -= o.harshShift;
    if (t36 !== null && t36 >= window.min && t36 <= window.max)
      notes.push('Harsh at a normal time: try a slightly shorter ratio or lower temperature.');
  }
  if (has('watery') && notFast) {
    shift += o.wateryShift;
    notes.push('Watery or thin: a slightly higher dose or shorter ratio may help.');
  }
  shift = Math.max(-o.maxShift, Math.min(o.maxShift, shift));

  if (has('channeling')) weight = Math.min(weight, o.channelWeight);
  if (t36 !== null) {
    if ((has('too_fast') && t36 > window.max) || (has('too_slow') && t36 < window.min)) {
      inconsistent = true;
      weight *= o.contradictWeight;
      notes.push('The time tag disagrees with the measured time. Check the time and yield you entered.');
    }
  }

  let tasteOk: boolean | null = null;
  if (negative) tasteOk = false;
  else if (has('great') || (rating !== null && rating >= 4)) {
    tasteOk = true;
    const w = Math.max(has('great') ? 1 : 0, rating !== null && rating >= 4 ? (rating - 3) / 2 : 0);
    if (t36 !== null) preference = { time: t36, weight: w };
  } else if (rating !== null && rating <= 2) tasteOk = false;

  return { weight, channeled: has('channeling'), targetShift: shift, tasteOk, preference, inconsistent, notes };
}
