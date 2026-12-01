// Phase 1 candidate comparison across truths and grinders (docs/MODEL.md §6).

import type { MachineInput } from '../engine';
import { BARISTA_EXPRESS } from '../machine-adapter';
import { CANDIDATES } from './candidates';
import { computeMetrics, type Metrics } from './metrics';
import { runWorld, type Candidate, type WorldBagRecord, type WorldConfig } from './world';

/** A stepless collar marked 0–40 (e.g. a flat-burr single-dose grinder). */
export const STEPLESS_40: MachineInput = Object.freeze({
  ...BARISTA_EXPRESS,
  scaleMin: 0,
  scaleMax: 40,
  step: 0.5,
  stepped: false,
  secondaryAdjustment: null,
});

/** A stepped 1–30 grinder without a secondary adjustment. */
export const STEPPED_30: MachineInput = Object.freeze({
  ...BARISTA_EXPRESS,
  scaleMin: 1,
  scaleMax: 30,
  step: 1,
  stepped: true,
  secondaryAdjustment: null,
});

export interface CompareScenario {
  label: string;
  config: Partial<WorldConfig>;
  filter?: (b: WorldBagRecord) => boolean;
}

export const COMPARE_SCENARIOS: readonly CompareScenario[] = [
  { label: 'Barista Express · linear truth', config: { truth: 'linear' } },
  { label: 'Barista Express · realistic truth', config: { truth: 'realistic' } },
  { label: 'Barista Express · realistic, 1st bag only', config: { truth: 'realistic' }, filter: (b) => b.bagIndex === 0 },
  { label: 'Barista Express · realistic, fully log-linear curve (c = 1)', config: { truth: 'realistic', curvature: 1 } },
  { label: 'Barista Express · realistic, fully linear curve (c = 0)', config: { truth: 'realistic', curvature: 0 } },
  { label: 'Barista Express · realistic + cliff (clogging plateau)', config: { truth: 'realistic', cliff: true } },
  { label: 'Barista Express · realistic, noisy (CV and channeling ×2)', config: { truth: 'realistic', noiseScale: 2 } },
  { label: 'Barista Express · realistic, inner burr re-zeroed from bag 4', config: { truth: 'realistic', innerBurrChangeAt: 3 } },
  { label: 'Stepless 0–40 · linear truth', config: { truth: 'linear', machine: STEPLESS_40 } },
  { label: 'Stepless 0–40 · realistic truth', config: { truth: 'realistic', machine: STEPLESS_40 } },
  { label: 'Stepped 1–30 · linear truth', config: { truth: 'linear', machine: STEPPED_30 } },
  { label: 'Stepped 1–30 · realistic truth', config: { truth: 'realistic', machine: STEPPED_30 } },
];

export interface CompareRow {
  scenario: string;
  candidate: string;
  metrics: Metrics;
}

export function runComparison(
  base: Partial<WorldConfig> = {},
  scenarios: readonly CompareScenario[] = COMPARE_SCENARIOS,
  candidates: readonly Candidate[] = CANDIDATES,
): CompareRow[] {
  const rows: CompareRow[] = [];
  for (const s of scenarios) {
    for (const c of candidates) {
      const cfg = { ...base, ...s.config };
      const m = cfg.machine ?? BARISTA_EXPRESS;
      const bags = runWorld(c, cfg);
      rows.push({
        scenario: s.label,
        candidate: c.name,
        metrics: computeMetrics(s.filter ? bags.filter(s.filter) : bags, { timeMin: m.targetTimeMin, timeMax: m.targetTimeMax }),
      });
    }
  }
  return rows;
}
