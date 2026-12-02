import type { BagRecord } from './simulator';

export interface Metrics {
  bags: number;
  /** Mean / median / p90 of shots until the first observed shot in the window (failures count as cap + 1). */
  shotsToDialInMean: number;
  shotsToDialInMedian: number;
  shotsToDialInP90: number;
  /** Share of bags with an in-window shot within 3 shots. */
  dialedWithin3: number;
  /** Share of bags never in the window within the simulated shots. */
  neverDialed: number;
  /** Next-shot |predicted − observed| t36, shots 2+ (leave-future-out). */
  timeMae: number;
  /** Next-shot |predicted − noise-free| t36, shots 2+. */
  timeMaeTrue: number;
  /** |pulled setting − ideal setting| for the first shot of a bag (the starting prior). */
  settingMaeStart: number;
  /** |pulled setting − ideal setting|, shots 2–4 (early dial-in). */
  settingMaeEarly: number;
  /** |pulled setting − ideal setting|, shots 2+. */
  settingMaeAll: number;
}

export interface MetricOptions {
  timeMin?: number;
  timeMax?: number;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** 1-based index of the first observed shot in [timeMin, timeMax], or null. */
export function shotsToDialIn(bag: BagRecord, timeMin = 25, timeMax = 30): number | null {
  const i = bag.shots.findIndex((s) => s.observedTime >= timeMin && s.observedTime <= timeMax);
  return i < 0 ? null : i + 1;
}

export function computeMetrics(bags: readonly BagRecord[], opts: MetricOptions = {}): Metrics {
  const timeMin = opts.timeMin ?? 25;
  const timeMax = opts.timeMax ?? 30;
  const stdi: number[] = [];
  let never = 0;
  let within3 = 0;
  const timeErr: number[] = [];
  const timeErrTrue: number[] = [];
  const setStart: number[] = [];
  const setEarly: number[] = [];
  const setAll: number[] = [];

  for (const bag of bags) {
    const n = shotsToDialIn(bag, timeMin, timeMax);
    if (n === null) never++;
    if (n !== null && n <= 3) within3++;
    stdi.push(n ?? bag.shots.length + 1);
    for (const s of bag.shots) {
      const err = Math.abs(s.setting - s.idealSetting);
      if (s.index === 0) setStart.push(err);
      else {
        setAll.push(err);
        if (s.index <= 3) setEarly.push(err);
      }
      if (s.predictedTime !== null) {
        timeErr.push(Math.abs(s.predictedTime - s.observedTime));
        timeErrTrue.push(Math.abs(s.predictedTime - s.trueTime));
      }
    }
  }

  return {
    bags: bags.length,
    shotsToDialInMean: mean(stdi),
    shotsToDialInMedian: quantile(stdi, 0.5),
    shotsToDialInP90: quantile(stdi, 0.9),
    dialedWithin3: bags.length ? within3 / bags.length : NaN,
    neverDialed: bags.length ? never / bags.length : NaN,
    timeMae: mean(timeErr),
    timeMaeTrue: mean(timeErrTrue),
    settingMaeStart: mean(setStart),
    settingMaeEarly: mean(setEarly),
    settingMaeAll: mean(setAll),
  };
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const f2 = (x: number) => x.toFixed(2);

/** Markdown table, one row per labelled metric set. */
export function formatTable(rows: ReadonlyArray<[label: string, m: Metrics]>): string {
  const header = [
    'scenario',
    'bags',
    'shots→dial-in mean',
    'median',
    'p90',
    '≤3 shots',
    'never',
    'time MAE obs (s)',
    'time MAE true (s)',
    'setting MAE 1st',
    'setting MAE 2–4',
    'setting MAE 2+',
  ];
  const lines = [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`];
  for (const [label, m] of rows) {
    lines.push(
      `| ${[
        label,
        String(m.bags),
        f2(m.shotsToDialInMean),
        m.shotsToDialInMedian.toFixed(1),
        m.shotsToDialInP90.toFixed(1),
        pct(m.dialedWithin3),
        pct(m.neverDialed),
        f2(m.timeMae),
        f2(m.timeMaeTrue),
        f2(m.settingMaeStart),
        f2(m.settingMaeEarly),
        f2(m.settingMaeAll),
      ].join(' | ')} |`,
    );
  }
  return lines.join('\n');
}
