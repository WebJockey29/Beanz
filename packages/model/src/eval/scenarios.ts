import * as dialin from '../dialin';
import { computeMetrics, type Metrics } from './metrics';
import { simulate, type BagRecord, type DialInModel, type SimConfig, type SimOptions } from './simulator';

/** The current (legacy-equivalent) model, as the simulator drives it. */
export const currentModel: DialInModel = {
  learnFromHistory: (bags) => dialin.learnFromHistory(bags),
  startingSetting: (roast, h) => dialin.startingSetting(roast, h as dialin.HistoryInput),
  recommend: (shots, h) => dialin.recommend(shots, h as dialin.HistoryInput),
  fitBag: (shots, h) => dialin.fitBag(shots, h as dialin.HistoryInput),
  predictTime: (fit, s) => dialin.predictTime(fit, s),
};

export interface Scenario {
  label: string;
  config: Partial<SimConfig>;
  options?: SimOptions;
  /** Keep only some bags (e.g. by position in the user's sequence). */
  filter?: (bag: BagRecord) => boolean;
}

export const SCENARIOS: readonly Scenario[] = [
  { label: 'realistic (default)', config: {} },
  { label: 'clean (σ 0.5 s, no channeling, no aging)', config: { noiseSd: 0.5, channelProb: 0, agingPerShot: 0 } },
  { label: 'noisy (σ 2 s, 15 % channeling)', config: { noiseSd: 2, channelProb: 0.15 } },
  { label: 'wide k (1–8 s/step)', config: { kRange: [1, 8] } },
  { label: 'realistic, 1st bag (no history)', config: {}, filter: (b) => b.bagIndex === 0 },
  { label: 'realistic, bags 2–3', config: {}, filter: (b) => b.bagIndex >= 1 && b.bagIndex <= 2 },
  { label: 'realistic, bags 4+', config: {}, filter: (b) => b.bagIndex >= 3 },
  { label: 'ablation: history off', config: {}, options: { useHistory: false } },
];

export function runScenarios(
  model: DialInModel = currentModel,
  base: Partial<SimConfig> = {},
  scenarios: readonly Scenario[] = SCENARIOS,
): Array<[string, Metrics]> {
  const cache = new Map<string, BagRecord[]>();
  return scenarios.map((s) => {
    const key = JSON.stringify([s.config, s.options ?? {}]);
    let bags = cache.get(key);
    if (!bags) {
      bags = simulate(model, { ...base, ...s.config }, s.options);
      cache.set(key, bags);
    }
    return [s.label, computeMetrics(s.filter ? bags.filter(s.filter) : bags)];
  });
}
