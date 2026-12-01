import { describe, expect, test } from 'vitest';
import * as port from '../src/dialin';
import { BARISTA_EXPRESS } from '../src/index';
import { createRng } from '../src/eval/rng';
import { CANDIDATES, engineCandidate, LEGACY, toLegacyRoast, toLegacyShot } from '../src/eval/candidates';
import { COMPARE_SCENARIOS, runComparison, STEPLESS_40, STEPPED_30 } from '../src/eval/compare';
import { IDENTITY, legacyTransformed, logTransform } from '../src/eval/legacy-transform';
import { runWorld } from '../src/eval/world';

describe('legacy-transform', () => {
  test('identity transform reproduces the legacy port', () => {
    const rng = createRng(77);
    const m = legacyTransformed(IDENTITY);
    for (let trial = 0; trial < 200; trial++) {
      const mk = () =>
        Array.from({ length: Math.floor(rng.uniform(0, 7)) }, () => ({
          setting: Math.round(rng.uniform(1, 16)),
          dose: 18,
          time: rng.uniform(10, 50),
          yield: rng.uniform(25, 45),
          taste: rng.pick(['sour', 'bitter', 'balanced', undefined] as const),
        }));
      const past = Array.from({ length: Math.floor(rng.uniform(0, 4)) }, () => ({ roast: rng.pick(['light', 'medium', 'dark'] as const), shots: mk() }));
      const shots = mk();
      const hT = m.learnFromHistory(past);
      const hP = port.learnFromHistory(past);
      expect(hT.secondsPerStep).toBe(hP.secondsPerStep);
      expect(hT.startByRoast).toEqual(hP.startByRoast);
      const rT = m.recommend(shots, hT);
      const rP = port.recommend(shots, hP);
      expect(rT?.setting).toBe(rP?.setting);
      expect(rT?.exactSetting).toBe(rP?.exactSetting);
      const fT = m.fitBag(shots, hT);
      const fP = port.fitBag(shots, hP);
      if (fT && fP) expect(m.predictTime(fT, 7)).toBeCloseTo(port.predictTime(fP, 7), 9);
    }
  });

  test('log transform round-trips and moves less than linear after a choked shot', () => {
    const tf = logTransform();
    expect(tf.t(tf.y(30))).toBeCloseTo(30, 12);
    const shots = [{ setting: 3, dose: 18, time: 60, yield: 36 }];
    const lin = legacyTransformed(IDENTITY).recommend(shots)!;
    const log = legacyTransformed(tf).recommend(shots)!;
    expect(log.exactSetting).toBeLessThan(lin.exactSetting);
  });
});

describe('candidate adapters', () => {
  test('contract shots and roasts map onto legacy ones', () => {
    expect(toLegacyShot({ grindSetting: 5, doseG: 18, timeS: 27, yieldG: 36, feedbackTags: ['great'] })).toEqual({
      setting: 5,
      dose: 18,
      time: 27,
      yield: 36,
      taste: 'balanced',
    });
    expect(toLegacyShot({ grindSetting: 5, doseG: 18, feedbackTags: ['sour', 'bitter'] }).taste).toBeUndefined();
    expect(toLegacyShot({ grindSetting: 5, doseG: 18, rating: 5 }).taste).toBe('balanced');
    expect(toLegacyRoast({ roastLevel: 'medium_light' })).toBe('medium');
    expect(toLegacyRoast({ roastLevel: 'dark' })).toBe('dark');
    expect(toLegacyRoast(null)).toBeNull();
  });
});

describe('world simulator', () => {
  test('deterministic per seed; different seeds differ', () => {
    const c = engineCandidate('v', {});
    expect(runWorld(c, { users: 3, seed: 4 })).toStrictEqual(runWorld(c, { users: 3, seed: 4 }));
    expect(runWorld(c, { users: 3, seed: 5 })).not.toStrictEqual(runWorld(c, { users: 3, seed: 4 }));
  });

  test('every candidate faces the same world (same bags and first-shot ideal)', () => {
    const a = runWorld(LEGACY, { users: 4 });
    const b = runWorld(CANDIDATES[2]!, { users: 4 });
    expect(a.map((x) => [x.roast, x.kTrue, x.pref, x.shots[0]!.idealSetting])).toEqual(
      b.map((x) => [x.roast, x.kTrue, x.pref, x.shots[0]!.idealSetting]),
    );
  });

  test('settings stay on each machine scale', () => {
    for (const machine of [BARISTA_EXPRESS, STEPLESS_40, STEPPED_30]) {
      for (const truth of ['linear', 'realistic'] as const) {
        const bags = runWorld(engineCandidate('v', {}), { users: 3, machine, truth, cliff: truth === 'realistic' });
        for (const s of bags.flatMap((x) => x.shots)) {
          expect(s.setting).toBeGreaterThanOrEqual(-1e-9);
          expect(s.setting).toBeLessThanOrEqual(15 + 1e-9);
          expect(s.observedTime).toBeGreaterThanOrEqual(12);
          expect(s.observedTime).toBeLessThanOrEqual(90);
        }
      }
    }
  });

  test('comparison: the adopted candidate beats the legacy baseline on both truths (small run)', () => {
    const sc = COMPARE_SCENARIOS.filter((s) => s.label.startsWith('Barista Express · ') && s.label.endsWith('truth'));
    const rows = runComparison({ users: 60 }, sc, [CANDIDATES[0]!, CANDIDATES[2]!]);
    const get = (scenario: string, cand: string) => rows.find((r) => r.scenario.includes(scenario) && r.candidate.startsWith(cand))!.metrics;
    for (const truth of ['linear', 'realistic']) {
      expect(get(truth, 'C').shotsToDialInMean).toBeLessThanOrEqual(get(truth, 'A').shotsToDialInMean + 0.05);
      expect(get(truth, 'C').settingMaeStart).toBeLessThan(get(truth, 'A').settingMaeStart);
    }
  });
});
