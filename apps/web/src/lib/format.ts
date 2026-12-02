import type { FeedbackTag, Machine, Process, RoastLevel } from '@beanz/shared';

export const ROAST_LABEL: Record<RoastLevel, string> = {
  light: 'Light',
  medium_light: 'Medium-light',
  medium: 'Medium',
  medium_dark: 'Medium-dark',
  dark: 'Dark',
};

export const PROCESS_LABEL: Record<Process, string> = {
  washed: 'Washed',
  natural: 'Natural',
  honey: 'Honey',
  anaerobic: 'Anaerobic',
  wet_hulled: 'Wet-hulled',
  other: 'Other',
};

/** Chip copy for feedback tags; order matches how people taste then time a shot. */
export const TAG_LABEL: Record<FeedbackTag, string> = {
  great: 'Great',
  sour: 'Sour',
  bitter: 'Bitter',
  harsh: 'Harsh',
  watery: 'Watery / thin',
  too_fast: 'Too fast',
  too_slow: 'Too slow',
  channeling: 'Channeling',
};

/** Tags that contradict each other: picking one clears the other. */
export const EXCLUSIVE_TAGS: Partial<Record<FeedbackTag, FeedbackTag[]>> = {
  too_fast: ['too_slow'],
  too_slow: ['too_fast'],
};

export function applyTagToggle(next: FeedbackTag[], prev: FeedbackTag[]): FeedbackTag[] {
  const added = next.filter((t) => !prev.includes(t));
  let out = next;
  for (const tag of added) {
    const clear = EXCLUSIVE_TAGS[tag] ?? [];
    out = out.filter((t) => !clear.includes(t));
  }
  return out;
}

/** Number with no trailing zeros, using the machine's step precision. */
export function formatSetting(value: number, _step = 1): string {
  // Up to 2 decimals, trailing zeros dropped. Stepless grinders are suggested to half a marking
  // (MODEL.md §3.2), e.g. 13.25 on a 0.5 scale, so those digits must not be rounded away.
  return Number(value.toFixed(2)).toString();
}

export function scaleSummary(m: Pick<Machine, 'scaleMin' | 'scaleMax' | 'step' | 'stepped'>): string {
  const kind = m.stepped ? `${formatSetting(m.step, m.step)} per click` : `stepless, marked every ${formatSetting(m.step, m.step)}`;
  return `${formatSetting(m.scaleMin, m.step)}–${formatSetting(m.scaleMax, m.step)}, ${kind}`;
}

export function daysSince(isoDate: string, now = new Date()): number {
  const d = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate);
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86_400_000));
}

export function roastAge(isoDate: string | null, now = new Date()): string | null {
  if (!isoDate) return null;
  const n = daysSince(isoDate, now);
  return n === 0 ? 'roasted today' : n === 1 ? 'roasted yesterday' : `${n} days off roast`;
}

export function confidenceWords(c: number): string {
  // Model v1.1 confidence = P(next shot lands in the window): ~0.3 for a new bag, ~0.7 dialled in.
  if (c >= 0.65) return 'Dialled in';
  if (c >= 0.4) return 'Good starting point';
  return 'First guess';
}

/**
 * Brew badge: what the model is doing, from predict()'s status and how many of this bag's shots
 * it used. Confidence alone can't tell a first guess from "your last shot ran fast" (a single
 * fast shot still has low confidence), so confidence stays the secondary text.
 */
export function statusWords(p: { status: string; shotsUsed: number; confidence: number }): string {
  if (p.shotsUsed <= 0 || p.status === 'start') return p.confidence >= 0.4 ? 'Good starting point' : 'First guess';
  switch (p.status) {
    case 'dialed':
      return 'Dialled in';
    case 'fast':
      return 'Go finer';
    case 'slow':
      return 'Go coarser';
    default:
      return 'Fine-tuning'; // in the window, but taste or the model says adjust
  }
}

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
