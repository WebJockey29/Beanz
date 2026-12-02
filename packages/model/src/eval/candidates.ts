// Model candidates for the Phase 1 comparison, all behind the world's Candidate interface.

import type { LegacyBag, LegacyShot } from '../dialin';
import type { BeanFeatures } from '../bean-prior';
import { expectedTimeAt, learnMachine, predict, type EngineOptionsInput, type PastBag, type ShotInput } from '../engine';
import { legacyOptionsForMachine } from '../machine-adapter';
import { IDENTITY, legacyTransformed, logTransform, type Transform } from './legacy-transform';
import type { Candidate } from './world';

/** Contract shot → legacy shot (taste from tags: sour/bitter alone, great or rating ≥ 4 → balanced). */
export function toLegacyShot(s: ShotInput): LegacyShot {
  const tags = new Set(s.feedbackTags ?? []);
  const shot: LegacyShot = { setting: s.grindSetting, dose: s.doseG, time: s.timeS ?? null, yield: s.yieldG ?? null };
  if (tags.has('sour') && !tags.has('bitter')) shot.taste = 'sour';
  else if (tags.has('bitter') && !tags.has('sour')) shot.taste = 'bitter';
  else if (tags.has('great') || (typeof s.rating === 'number' && s.rating >= 4 && !tags.size)) shot.taste = 'balanced';
  return shot;
}

/** 5-level roast → legacy 3-level roast (the in-between levels count as medium). */
export function toLegacyRoast(bean: BeanFeatures | null | undefined): LegacyBag['roast'] {
  const r = bean?.roastLevel;
  return r === 'light' || r === 'dark' ? r : r ? 'medium' : null;
}

function legacyLike(name: string, tfFor: (tRef: number) => Transform): Candidate {
  return {
    name,
    forBag(machine, past, bean) {
      const { options } = legacyOptionsForMachine(machine);
      const tRef = (machine.targetTimeMin + machine.targetTimeMax) / 2;
      const model = legacyTransformed(tfFor(tRef), options);
      const bags: LegacyBag[] = past.map((p) => ({ roast: toLegacyRoast(p.bean), shots: p.shots.map(toLegacyShot) }));
      const history = model.learnFromHistory(bags);
      const roast = toLegacyRoast(bean);
      return {
        next: (shots) =>
          shots.length ? (model.recommend(shots.map(toLegacyShot), history)?.setting ?? shots.at(-1)!.grindSetting) : model.startingSetting(roast, history),
        predictTime: (shots, setting) => {
          const fit = model.fitBag(shots.map(toLegacyShot), history);
          return fit ? model.predictTime(fit, setting) : null;
        },
      };
    },
  };
}

/** (a) The current model: legacy port (identity transform; tested identical to src/dialin.ts). */
export const LEGACY = legacyLike('A legacy linear (baseline)', () => IDENTITY);
/** (b) Same legacy machinery on ln(t36 − 6). */
export const LEGACY_LOG = legacyLike('B legacy machinery, log-time', (tRef) => logTransform(6, tRef));

/** v1.1 engine with options. */
export function engineCandidate(name: string, opts: EngineOptionsInput): Candidate {
  return {
    name,
    forBag(machine, past: readonly PastBag[], bean) {
      const learned = learnMachine(machine, past, opts);
      return {
        next: (shots) => predict(machine, shots, learned, bean, opts).setting,
        predictTime: (shots, setting) => expectedTimeAt(machine, shots, setting, learned, bean, opts),
      };
    },
  };
}

export const CANDIDATES: readonly Candidate[] = [
  LEGACY,
  LEGACY_LOG,
  engineCandidate('C v1.1 linear (adopted)', { form: 'linear' }),
  engineCandidate('D v1.1 log-time', { form: 'log' }),
  engineCandidate('C1 = C with the legacy dialed rule', { form: 'linear', dialedFromModel: false }),
  engineCandidate('C2 = C, skip channeled shots', { form: 'linear', skipChanneled: true }),
  engineCandidate('C3 = C, fixed σ, no forgetting', { form: 'linear', learnNoise: false, forgetting: 1 }),
  engineCandidate('C4 = C, no ±4-step cap', { form: 'linear', maxStepU: 0 }),
];
