import { describe, expect, test } from 'vitest';
import { computeMetrics, formatTable, shotsToDialIn } from '../src/eval/metrics';
import { createRng } from '../src/eval/rng';
import { currentModel, runScenarios } from '../src/eval/scenarios';
import { simulate, type BagRecord } from '../src/eval/simulator';
import { normalisedTime } from '../src/dialin';

describe('rng', () => {
  test('is deterministic per seed and roughly standard normal', () => {
    const a = createRng(42);
    const b = createRng(42);
    const xs = Array.from({ length: 5000 }, () => a.normal());
    expect(Array.from({ length: 5000 }, () => b.normal())).toEqual(xs);
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(Math.abs(sd - 1)).toBeLessThan(0.05);
    expect(createRng(43).next()).not.toBe(createRng(42).next());
    expect(() => a.pick([])).toThrow();
  });
});

describe('simulator', () => {
  test('is deterministic for a seed and differs across seeds', () => {
    const cfg = { seed: 3, users: 5 };
    expect(simulate(currentModel, cfg)).toStrictEqual(simulate(currentModel, cfg));
    expect(simulate(currentModel, { ...cfg, seed: 4 })).not.toStrictEqual(simulate(currentModel, cfg));
  });

  test('produces the configured shape; recorded shots normalise back to the observed time', () => {
    const bags = simulate(currentModel, { seed: 5, users: 3, bagsPerUser: 2, shotsPerBag: 4 });
    expect(bags).toHaveLength(6);
    for (const bag of bags) {
      expect(bag.shots).toHaveLength(4);
      expect(bag.shots[0]!.predictedTime).toBeNull();
      expect(bag.shots[1]!.predictedTime).not.toBeNull();
      for (const s of bag.shots) {
        expect(Number.isInteger(s.setting)).toBe(true);
        expect(s.setting).toBeGreaterThanOrEqual(1);
        expect(s.setting).toBeLessThanOrEqual(16);
      }
    }
  });

  test('noise-free world: observed equals true time and the yield normalisation inverts exactly', () => {
    const recorded: number[] = [];
    const spy = {
      ...currentModel,
      recommend: (shots: Parameters<typeof currentModel.recommend>[0], h: unknown) => {
        const last = shots.at(-1)!;
        recorded.push(normalisedTime(last)!);
        return currentModel.recommend(shots, h);
      },
    };
    const bags = simulate(spy, { seed: 9, users: 2, noiseSd: 0, channelProb: 0, shotsPerBag: 3 });
    const observed = bags.flatMap((b) => b.shots.slice(0, 2).map((s) => s.observedTime));
    observed.forEach((t, i) => expect(recorded[i]).toBeCloseTo(t, 9));
    for (const s of bags.flatMap((b) => b.shots)) expect(s.observedTime).toBeCloseTo(Math.max(12, s.trueTime), 9);
  });
});

describe('metrics', () => {
  const shot = (index: number, observedTime: number, setting = 5, idealSetting = 5) => ({
    index,
    setting,
    exactSetting: null,
    idealSetting,
    predictedTime: index ? observedTime + 1 : null,
    observedTime,
    trueTime: observedTime,
    channeled: false,
  });
  const bag = (times: number[]): BagRecord => ({
    user: 0,
    bagIndex: 0,
    roast: 'medium',
    kTrue: 3,
    pref: 27.5,
    shots: times.map((t, i) => shot(i, t, 5 + i, 5)),
  });

  test('shots-to-dial-in counts the first in-window shot, failures as cap + 1', () => {
    expect(shotsToDialIn(bag([20, 27, 28]))).toBe(2);
    expect(shotsToDialIn(bag([20, 22]))).toBeNull();
    const m = computeMetrics([bag([27]), bag([20, 22, 23])]);
    expect(m.shotsToDialInMean).toBe((1 + 4) / 2);
    expect(m.neverDialed).toBe(0.5);
    expect(m.dialedWithin3).toBe(0.5);
    expect(m.timeMae).toBe(1);
    expect(m.settingMaeStart).toBe(0);
    expect(m.settingMaeAll).toBe(1.5); // errors 1 and 2
  });

  test('empty input gives NaN, and the table formats every row', () => {
    expect(computeMetrics([]).timeMae).toBeNaN();
    const rows = runScenarios(currentModel, { users: 4 }, [{ label: 'tiny', config: {} }]);
    const table = formatTable(rows);
    expect(table.split('\n')).toHaveLength(3);
    expect(table).toContain('| tiny | 24 |');
  });

  test('baseline sanity: the current model dials in within a few shots on average', () => {
    const [[, m]] = runScenarios(currentModel, { users: 50 }, [{ label: 'r', config: {} }]) as [[string, ReturnType<typeof computeMetrics>]];
    expect(m.shotsToDialInMean).toBeLessThan(3);
    expect(m.settingMaeAll).toBeLessThan(m.settingMaeStart);
  });
});
