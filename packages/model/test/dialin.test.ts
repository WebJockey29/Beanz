// Port of every case in legacy/test/dialin.test.js (node:test -> Vitest), plus edge cases.
import { describe, expect, test } from 'vitest';
import {
  DEFAULTS,
  fitBag,
  learnFromHistory,
  normalisedTime,
  predictionLog,
  predictTime,
  recommend,
  startingSetting,
  targetTime,
  type LegacyShot,
} from '../src/index';

// A simulated grinder: t36 = base - k * setting, plus optional noise.
const simulate = (base: number, k: number, settings: number[], noise: number[] = []): LegacyShot[] =>
  settings.map((setting, i) => ({ setting, dose: 18, time: base - k * setting + (noise[i] ?? 0), yield: 36 }));

describe('legacy cases', () => {
  test('normalisedTime leaves an on-target shot unchanged', () => {
    expect(normalisedTime({ setting: 5, dose: 18, time: 28, yield: 36 })).toBe(28);
  });

  test('normalisedTime extends a shot that was stopped early', () => {
    // 18 g out in 20 s -> after the 6 s delay, 14 s for 18 g, so ~28 s more for 36 g.
    expect(normalisedTime({ setting: 5, dose: 18, time: 20, yield: 18 })).toBe(34);
  });

  test('normalisedTime rejects missing data', () => {
    expect(normalisedTime({ setting: 5, time: 0, yield: 36 })).toBeNull();
    expect(normalisedTime({ setting: 5, time: 25, yield: 0 })).toBeNull();
  });

  test('targetTime shifts with taste and stays in the window', () => {
    expect(targetTime(undefined)).toBe(27.5);
    expect(targetTime('sour')).toBe(29.5);
    expect(targetTime('bitter')).toBe(25.5);
    expect(targetTime('sour', null, { tasteShift: 10 })).toBe(30);
  });

  test('fast shot -> go finer', () => {
    const r = recommend([{ setting: 6, dose: 18, time: 18, yield: 36 }]);
    expect(r?.status).toBe('fast');
    // (18 - 27.5) / 3 = -3.17 -> 3 steps finer
    expect(r?.setting).toBe(3);
  });

  test('slow shot -> go coarser', () => {
    const r = recommend([{ setting: 3, dose: 18, time: 37, yield: 36 }]);
    expect(r?.status).toBe('slow');
    expect(r?.setting).toBe(6);
  });

  test('dialed-in shot keeps the setting', () => {
    const r = recommend([{ setting: 5, dose: 18, time: 27, yield: 36, taste: 'balanced' }]);
    expect(r?.status).toBe('dialed');
    expect(r?.change).toBe(0);
  });

  test('sour shot in the window nudges finer', () => {
    const r = recommend([{ setting: 5, dose: 18, time: 26, yield: 36, taste: 'sour' }]);
    expect(r?.status).toBe('taste');
    expect(r?.setting).toBe(4);
  });

  test('bag k moves toward the truth with every reading', () => {
    // Real grinder: 5 s per step. Starting guess is 3.
    const shots = simulate(52, 5, [7, 5, 6, 4, 5, 6]);
    const ks: number[] = [];
    for (let n = 2; n <= shots.length; n++) ks.push(fitBag(shots.slice(0, n))!.k);
    for (let i = 1; i < ks.length; i++) expect(ks[i]!).toBeGreaterThanOrEqual(ks[i - 1]! - 1e-9);
    expect(ks.at(-1)!).toBeGreaterThan(4.3);
  });

  test('prediction error shrinks as readings accumulate', () => {
    const shots = simulate(52, 5, [7, 5, 6, 4, 5, 6, 5]);
    const log = predictionLog(shots);
    expect(Math.abs(log[0]!.error)).toBeGreaterThan(3); // first prediction uses the starting guess
    expect(Math.abs(log.at(-1)!.error)).toBeLessThan(0.5);
  });

  test('one channeled shot does not wreck the fit', () => {
    const clean = simulate(52, 5, [7, 5, 6, 4]);
    const noisy = simulate(52, 5, [7, 5, 6, 4], [0, 0, -12, 0]);
    expect(Math.abs(fitBag(noisy)!.k - fitBag(clean)!.k)).toBeLessThan(1.5);
  });

  test('history from earlier bags carries the machine k into a new bag', () => {
    const old = [
      { roast: 'medium', shots: simulate(50, 5, [6, 4, 5]) },
      { roast: 'medium', shots: simulate(48, 5, [5, 3, 4]) },
    ];
    const h = learnFromHistory(old);
    expect(h.secondsPerStep).toBeGreaterThan(4.3);
    // New bag, one shot 10 s fast: with k~5 that's 2 steps, not 3 as the guess would say.
    const r = recommend([{ setting: 6, dose: 18, time: 17.5, yield: 36 }], h);
    expect(r?.setting).toBe(4);
    expect(r?.sensitivitySource).toBe('history');
  });

  test('learns your preferred shot time from balanced ratings', () => {
    const bag = {
      roast: 'medium',
      shots: [29, 29.5, 29, 29.5, 29].map((time) => ({ setting: 5, time, yield: 36, taste: 'balanced' })),
    };
    const h = learnFromHistory([bag]);
    expect(h.preferredTime).toBeGreaterThan(28.5);
    expect(h.preferredTime).toBeLessThanOrEqual(30);
    expect(targetTime(undefined, h)).toBe(h.preferredTime);
  });

  test('starting setting learned per roast, with offsets as fallback', () => {
    const dialed = (roast: string, setting: number) => ({
      roast,
      shots: [{ setting, time: 27.5, yield: 36, taste: 'balanced' }],
    });
    const h = learnFromHistory([dialed('medium', 4), dialed('medium', 6), dialed('light', 2)]);
    expect(startingSetting('light', h)).toBe(2);
    expect(startingSetting('medium', h)).toBe(5);
    // No dark bags yet: medium-equivalent median (3, 4, 6 -> 4) + 1.
    expect(startingSetting('dark', h)).toBe(5);
    expect(startingSetting('dark', null)).toBe(6);
  });

  test('suggests inner burr change when out of range', () => {
    const r = recommend([{ setting: 1, dose: 18, time: 12, yield: 36 }]);
    expect(r?.setting).toBe(1);
    expect(r?.notes.some((n) => n.includes('inner burr'))).toBe(true);
  });

  test('no shots -> no recommendation', () => {
    expect(recommend([])).toBeNull();
  });
});

describe('edge cases', () => {
  test('zero shots: fitBag null, predictionLog empty, history from no bags is the prior', () => {
    expect(fitBag([])).toBeNull();
    expect(predictionLog([])).toEqual([]);
    const h = learnFromHistory([]);
    expect(h).toEqual({
      secondsPerStep: DEFAULTS.secondsPerStep,
      kEvidence: DEFAULTS.machinePriorStrength,
      preferredTime: 27.5,
      balancedCount: 0,
      startByRoast: {},
      bagCount: 0,
      shotCount: 0,
    });
  });

  test('one shot: k is the starting guess and the anchor is that shot', () => {
    const fit = fitBag([{ setting: 5, time: 30, yield: 36 }])!;
    expect(fit.k).toBe(3);
    expect(fit.kSource).toBe('starting guess');
    expect(fit.anchorT).toBe(30);
    expect(predictTime(fit, 6)).toBe(27);
    expect(predictionLog([{ setting: 5, time: 30, yield: 36 }])).toEqual([]);
  });

  test('shots with no time/yield or a non-finite setting are ignored', () => {
    const shots: LegacyShot[] = [
      { setting: 5, time: 30, yield: 36 },
      { setting: 4, time: null, yield: 36 },
      { setting: Number.NaN, time: 25, yield: 36 },
    ];
    const r = recommend(shots)!;
    expect(r.lastNormalisedTime).toBe(30);
    expect(fitBag([{ setting: 4, yield: 36 }])).toBeNull();
    // predictionLog skips shots without a time but keeps original indices. Legacy quirk:
    // a shot with a non-finite setting is still logged, with a NaN prediction.
    const log = predictionLog([...shots, { setting: 6, time: 27, yield: 36 }]);
    expect(log.map((e) => e.index)).toEqual([2, 3]);
    expect(log[0]!.predicted).toBeNaN();
  });

  test('dose falls back to the default and a different dose is flagged', () => {
    expect(normalisedTime({ setting: 5, time: 28, yield: 36 })).toBe(28);
    const r = recommend([{ setting: 5, dose: 20, time: 27, yield: 40 }])!;
    expect(r.notes[0]).toMatch(/Dose was 20 g/);
  });

  test('very short shots use half the time as flow delay', () => {
    // time 8 -> delay 4, (8 - 4) * 36 / 36 + 4 = 8
    expect(normalisedTime({ setting: 1, time: 8, yield: 36 })).toBe(8);
    expect(normalisedTime({ setting: 1, time: 8, yield: 18 })).toBe(12);
  });

  test('scale edge: clamps to max and suggests a coarser inner burr', () => {
    const r = recommend([{ setting: 16, time: 60, yield: 36 }])!;
    expect(r.setting).toBe(16);
    expect(r.change).toBe(0);
    expect(r.notes.some((n) => n.includes('inner burr one step coarser'))).toBe(true);
  });

  test('channeling and yield notes', () => {
    const r = recommend([{ setting: 2, time: 10, yield: 50 }])!;
    expect(r.notes.some((n) => n.includes('channeling'))).toBe(true);
    expect(r.notes.some((n) => n.includes('Stop the shot nearer 36 g'))).toBe(true);
  });

  test('dialed shot whose exact solution differs keeps the setting with a note', () => {
    const r = recommend([{ setting: 5, time: 25.2, yield: 36, taste: 'balanced' }], null, { secondsPerStep: 1 })!;
    expect(r.status).toBe('dialed');
    expect(r.setting).toBe(5);
    expect(r.exactSetting).toBeLessThan(4.5);
    expect(r.notes.at(-1)).toMatch(/stays put/);
    expect(r.predictedTime).toBe(25.2);
  });

  test('bitter shot in the window nudges coarser', () => {
    const r = recommend([{ setting: 5, time: 29, yield: 36, taste: 'bitter' }])!;
    expect(r.status).toBe('taste');
    expect(r.targetTime).toBe(25.5);
    expect(r.setting).toBe(6);
  });

  test('extreme outlier: k stays within bounds and the robust weights hold', () => {
    const shots = simulate(52, 5, [7, 5, 6, 4, 5], [0, 0, -40, 0, 0]);
    const k = fitBag(shots)!.k;
    expect(k).toBeGreaterThanOrEqual(DEFAULTS.minK);
    expect(k).toBeLessThanOrEqual(DEFAULTS.maxK);
    expect(Math.abs(k - 5)).toBeLessThan(1.5);
  });

  test('k is clamped to [minK, maxK]', () => {
    // Coarser runs slower: physically impossible slope -> clamped to minK.
    const inverted = [
      { setting: 4, time: 20, yield: 36 },
      { setting: 8, time: 40, yield: 36 },
      { setting: 6, time: 30, yield: 36 },
    ];
    expect(fitBag(inverted)!.k).toBe(DEFAULTS.minK);
    expect(learnFromHistory([{ shots: simulate(300, 40, [1, 3, 5, 7]) }]).secondsPerStep).toBe(DEFAULTS.maxK);
  });

  test('unknown or missing roast uses the default start', () => {
    expect(startingSetting(undefined)).toBe(5);
    expect(startingSetting('unknown')).toBe(5);
    expect(startingSetting('light', null, { minSetting: 6 })).toBe(6);
  });

  test('prototype keys as roast do not crash (legacy JS would throw on "toString")', () => {
    expect(startingSetting('toString')).toBe(5);
    const h = learnFromHistory([{ roast: 'toString', shots: [{ setting: 5, time: 27.5, yield: 36 }] }]);
    expect(h.startByRoast).toEqual({ light: 4, medium: 5, dark: 6 });
  });

  test('kSource reports where k came from', () => {
    const h = learnFromHistory([{ roast: 'medium', shots: simulate(50, 4, [6, 4, 5]) }]);
    expect(fitBag(simulate(50, 4, [5]), h)!.kSource).toBe('history');
    expect(fitBag(simulate(50, 4, [5, 6]), h)!.kSource).toBe('this bag + history');
    expect(fitBag(simulate(50, 4, [5, 6]))!.kSource).toBe('this bag');
  });
});
