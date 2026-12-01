import { describe, expect, test } from 'vitest';
import { PredictionResult } from '../../shared/src/prediction';
import {
  BARISTA_EXPRESS,
  ENGINE_DEFAULTS,
  engineShotTime,
  expectedTimeAt,
  learnMachine,
  parseLearnedParams,
  predict,
  type MachineInput,
  type PastBag,
  type ShotInput,
} from '../src/index';

const shot = (grindSetting: number, timeS: number, extra: Partial<ShotInput> = {}): ShotInput => ({
  grindSetting,
  doseG: 18,
  timeS,
  yieldG: 36,
  ...extra,
});
const STEPLESS: MachineInput = { ...BARISTA_EXPRESS, scaleMin: 0, scaleMax: 40, step: 0.5, stepped: false, secondaryAdjustment: null };
const valid = (p: unknown) => expect(PredictionResult.safeParse(p).success).toBe(true);

/** A bag on a linear grinder: t = a − k·setting. */
const bagOn = (a: number, k: number, settings: number[], tags: ShotInput['feedbackTags'] = []): PastBag => ({
  shots: settings.map((s) => shot(s, a - k * s, { feedbackTags: tags })),
  bean: { roastLevel: 'medium' },
});

describe('predict: starting recommendation (no shots)', () => {
  test('no history: legacy start (5 for medium on the Barista Express), roast moves it', () => {
    const p = predict(BARISTA_EXPRESS, [], null, { roastLevel: 'medium' });
    valid(p);
    expect(p).toMatchObject({ setting: 5, status: 'start', shotsUsed: 0, targetTime: 27.5 });
    expect(p.range[0]).toBeLessThan(5);
    expect(p.range[1]).toBeGreaterThan(5);
    expect(p.confidence).toBeGreaterThan(0);
    expect(p.confidence).toBeLessThan(0.5);
    expect(predict(BARISTA_EXPRESS, [], null, { roastLevel: 'light' }).setting).toBe(4);
    expect(predict(BARISTA_EXPRESS, [], null, { roastLevel: 'dark' }).setting).toBe(6);
    expect(p.reasons[0]).toMatch(/No history yet/);
  });

  test('history moves the start and tightens the range', () => {
    // these beans hit 27.5 s near setting 6 (45 − 3·5.83)
    const past = [bagOn(45, 3, [6, 5, 6, 6]), bagOn(44, 3, [6, 5, 5]), bagOn(45.5, 3, [6, 5, 6, 6])];
    const fresh = predict(BARISTA_EXPRESS, [], null, { roastLevel: 'medium' });
    const p = predict(BARISTA_EXPRESS, [], past, { roastLevel: 'medium' });
    expect(p.setting).toBe(6);
    expect(p.range[1] - p.range[0]).toBeLessThan(fresh.range[1] - fresh.range[0]);
    expect(p.confidence).toBeGreaterThan(fresh.confidence);
    expect(p.reasons[0]).toMatch(/3 previous bags/);
  });

  test('works on a stepless 0–40 scale (half-marking resolution)', () => {
    const p = predict(STEPLESS, [], null, null);
    valid(p);
    expect((p.setting * 4) % 1).toBe(0);
    expect(p.setting).toBeCloseTo((4 / 15) * 40, 0);
  });
});

describe('predict: next shot', () => {
  test('direction: fast → finer, slow → coarser, in window + great → keep', () => {
    const fast = predict(BARISTA_EXPRESS, [shot(5, 18)]);
    expect(fast.status).toBe('fast');
    expect(fast.setting).toBeLessThan(5);
    const slow = predict(BARISTA_EXPRESS, [shot(5, 38)]);
    expect(slow.status).toBe('slow');
    expect(slow.setting).toBeGreaterThan(5);
    const ok = predict(BARISTA_EXPRESS, [shot(5, 27.5, { feedbackTags: ['great'] })]);
    expect(ok).toMatchObject({ status: 'dialed', setting: 5 });
    expect(ok.confidence).toBeGreaterThan(fast.confidence);
    for (const p of [fast, slow, ok]) valid(p);
  });

  test('a single correction is capped at ±4 Barista-Express steps', () => {
    const p = predict(BARISTA_EXPRESS, [shot(10, 90)]);
    expect(p.setting).toBe(14);
    expect(p.exactSetting).toBeGreaterThan(14);
    expect(predict(BARISTA_EXPRESS, [shot(10, 90)], null, null, { maxStepU: 0 }).setting).toBeGreaterThan(14);
  });

  test('sour in window aims longer than bitter in window', () => {
    const sour = predict(BARISTA_EXPRESS, [shot(6, 26, { feedbackTags: ['sour'] })]);
    const bitter = predict(BARISTA_EXPRESS, [shot(6, 29, { feedbackTags: ['bitter'] })]);
    expect(sour.targetTime).toBeGreaterThan(bitter.targetTime);
    expect(sour.status).toBe('taste');
  });

  test('a channeled shot counts for little and is never "dialed"', () => {
    const base = [shot(5, 32), shot(6, 29)];
    const cleanShots = [...base, shot(6, 18)];
    const taggedShots = [...base, shot(6, 18, { feedbackTags: ['channeling'] as const })];
    const tagged = predict(BARISTA_EXPRESS, taggedShots);
    expect(tagged.setting).toBeGreaterThanOrEqual(predict(BARISTA_EXPRESS, cleanShots).setting);
    expect(expectedTimeAt(BARISTA_EXPRESS, taggedShots, 6)).toBeGreaterThan(expectedTimeAt(BARISTA_EXPRESS, cleanShots, 6));
    expect(tagged.reasons[0]).toMatch(/channeling/);
    const inWindow = predict(BARISTA_EXPRESS, [shot(5, 27, { feedbackTags: ['channeling'] })]);
    expect(inWindow.status).not.toBe('dialed');
  });

  test('an outlier among consistent shots is down-weighted (joint robust fit)', () => {
    const consistent = [shot(3, 34), shot(4, 31), shot(4, 30.5), shot(4, 31.2)];
    const withOutlier = [shot(5, 15), ...consistent]; // 15 s at 5 is ~10 s off the line
    const t4 = expectedTimeAt(BARISTA_EXPRESS, consistent, 4);
    const shift = Math.abs(expectedTimeAt(BARISTA_EXPRESS, withOutlier, 4) - t4);
    const shiftNonRobust = Math.abs(expectedTimeAt(BARISTA_EXPRESS, withOutlier, 4, null, null, { robustC: 1e9 }) - t4);
    expect(shift).toBeLessThan(2);
    expect(shift).toBeLessThan(shiftNonRobust / 1.5);
    expect(predict(BARISTA_EXPRESS, withOutlier).setting).toBe(predict(BARISTA_EXPRESS, consistent).setting);
  });

  test('two misses on the same side at one setting force a one-step move', () => {
    const past = [bagOn(80, 11, [4, 5, 4, 5]), bagOn(82, 11, [5, 4, 5]), bagOn(81, 11, [4, 5])]; // a steep grinder
    const shots = [shot(3, 31), shot(3, 31.1)];
    expect(predict(BARISTA_EXPRESS, shots, past, null, { unstick: false }).setting).toBe(3); // rounding dead-zone
    const p = predict(BARISTA_EXPRESS, shots, past, null);
    expect(p.setting).toBe(4);
    expect(p.reasons.join(' ')).toMatch(/Two shots in a row/);
  });

  test('scale edges: suggests the inner burr only when the machine has one', () => {
    const fine = predict(BARISTA_EXPRESS, [shot(1, 10), shot(1, 10.5)]);
    expect(fine.setting).toBe(1);
    expect(fine.reasons.join(' ')).toMatch(/inner burr one step finer/);
    const coarse = predict(BARISTA_EXPRESS, [shot(16, 80), shot(16, 75)]);
    expect(coarse.setting).toBe(16);
    expect(coarse.reasons.join(' ')).toMatch(/inner burr one step coarser/);
    const plain = predict({ ...BARISTA_EXPRESS, secondaryAdjustment: null }, [shot(1, 10), shot(1, 10.5)]);
    expect(plain.reasons.join(' ')).not.toMatch(/inner burr/);
    for (const p of [fine, coarse, plain]) {
      valid(p);
      expect(p.range[0]).toBeGreaterThanOrEqual(1);
      expect(p.range[1]).toBeLessThanOrEqual(16);
    }
  });

  test('extreme and invalid inputs stay valid', () => {
    valid(predict(BARISTA_EXPRESS, [shot(5, 300)]));
    valid(predict(BARISTA_EXPRESS, [shot(5, 0.5)]));
    const noTime = predict(BARISTA_EXPRESS, [shot(5, 27, { timeS: null })]);
    expect(noTime.status).toBe('start');
    const nanSetting = predict(BARISTA_EXPRESS, [shot(NaN, 27)]);
    expect(nanSetting.status).toBe('start');
    const dose = predict(BARISTA_EXPRESS, [shot(5, 20, { doseG: 20 })]);
    expect(dose.reasons.join(' ')).toMatch(/Dose was 20 g/);
  });

  test('stepless output lands on the half-marking grid', () => {
    const p = predict(STEPLESS, [shot(12, 20)]);
    expect(p.setting).toBeLessThan(12);
    expect((p.setting * 4) % 1).toBe(0);
    valid(p);
  });

  test('converges on a noise-free linear grinder within a few shots', () => {
    const truth = (s: number) => 45 - 3.5 * s; // ideal 27.5 s at s = 5
    const shots: ShotInput[] = [];
    let s = predict(BARISTA_EXPRESS, [], null, { roastLevel: 'dark' }).setting;
    for (let i = 0; i < 4; i++) {
      shots.push(shot(s, truth(s)));
      s = predict(BARISTA_EXPRESS, shots).setting;
    }
    expect(s).toBe(5);
  });
});

describe('learnMachine / learnedParams', () => {
  const past = [bagOn(46, 4, [4, 6, 5, 5]), bagOn(44, 4, [3, 5, 4, 4]), bagOn(47, 4, [5, 6, 5])];

  test('learns the slope (s per full scale) from within-bag differences', () => {
    const L = learnMachine(BARISTA_EXPRESS, past);
    expect(L.slope.mean / 15).toBeGreaterThan(3.4);
    expect(L.slope.mean / 15).toBeLessThan(4.3);
    expect(L.slopeBags).toBe(3);
    expect(L).toMatchObject({ version: 1, model: 'beanz-v1.1', form: 'linear', bagCount: 3, shotCount: 11, secondaryValue: 5 });
    expect(learnMachine(BARISTA_EXPRESS, []).slope.mean).toBe(45);
  });

  test('round-trips through JSON and is used as history', () => {
    const L = learnMachine(BARISTA_EXPRESS, past);
    const stored = JSON.parse(JSON.stringify(L));
    expect(parseLearnedParams(stored)).toEqual(L);
    const shots = [shot(5, 22)];
    expect(predict(BARISTA_EXPRESS, shots, stored)).toEqual(predict(BARISTA_EXPRESS, shots, past));
    expect(predict({ ...BARISTA_EXPRESS, learnedParams: stored }, shots)).toEqual(predict(BARISTA_EXPRESS, shots, past));
  });

  test('rejects other versions/forms and malformed data (→ defaults)', () => {
    const L = learnMachine(BARISTA_EXPRESS, past);
    expect(parseLearnedParams({ ...L, version: 2 })).toBeNull();
    expect(parseLearnedParams(L, { form: 'log' })).toBeNull();
    expect(parseLearnedParams({ ...L, slope: { mean: -1, var: 1 } })).toBeNull();
    expect(parseLearnedParams({ ...L, start: { ...L.start, roastAdjU: { light: 'x' } } })).toBeNull();
    expect(parseLearnedParams(null)).toBeNull();
    expect(parseLearnedParams('x')).toBeNull();
    expect(predict(BARISTA_EXPRESS, [], { ...L, version: 9 } as never)).toEqual(predict(BARISTA_EXPRESS, [], null));
  });

  test('preference learns from great shots (clamped to the window)', () => {
    const liked = [{ shots: [shot(5, 29.5, { feedbackTags: ['great'] }), shot(5, 29.8, { feedbackTags: ['great'] })] }];
    const L = learnMachine(BARISTA_EXPRESS, Array(4).fill(liked[0]));
    expect(L.preferredTime).toBeGreaterThan(28.8);
    expect(L.preferredTime).toBeLessThanOrEqual(30);
  });

  test('an inner-burr change since learning shifts the start and widens it', () => {
    const L = learnMachine(BARISTA_EXPRESS, past);
    const moved: MachineInput = { ...BARISTA_EXPRESS, secondaryAdjustment: { ...BARISTA_EXPRESS.secondaryAdjustment!, value: 4 } };
    const same = predict(BARISTA_EXPRESS, [], L, null);
    const after = predict(moved, [], L, null);
    expect(after.setting).toBeGreaterThan(same.setting); // finer inner burr → coarser outer dial
    expect(after.range[1] - after.range[0]).toBeGreaterThanOrEqual(same.range[1] - same.range[0]);
    expect(after.reasons.join(' ')).toMatch(/Inner burr moved/);
  });

  test('log form is available as an option', () => {
    const p = predict(BARISTA_EXPRESS, [shot(5, 18)], null, null, { form: 'log' });
    valid(p);
    expect(p.setting).toBeLessThan(5);
    expect(ENGINE_DEFAULTS.form).toBe('linear');
  });
});

describe('predict: shots logged without a yield (TEST_REPORT bug 1)', () => {
  const noYield = (setting: number, timeS: number, extra: Partial<ShotInput> = {}) =>
    shot(setting, timeS, { yieldG: null, ...extra });

  test('engineShotTime: raw time with the yield assumed; t36 when the yield is logged', () => {
    expect(engineShotTime(noYield(5, 19), 2)).toEqual({ t: 19, yieldAssumed: true });
    expect(engineShotTime(shot(5, 30), 2)).toEqual({ t: 30, yieldAssumed: false });
    expect(engineShotTime(shot(5, 30, { yieldG: 40 }), 2)!.t).toBeCloseTo(6 + 24 * (36 / 40), 6);
    expect(engineShotTime(noYield(5, 0), 2)).toBeNull();
    expect(engineShotTime(shot(5, 30, { timeS: null }), 2)).toBeNull();
  });

  test('a fast shot with no yield moves the recommendation finer and is counted', () => {
    const start = predict(BARISTA_EXPRESS, [], null, { roastLevel: 'medium' });
    const p = predict(BARISTA_EXPRESS, [noYield(start.setting, 19, { feedbackTags: ['too_fast'] })], null, {
      roastLevel: 'medium',
    });
    valid(p);
    expect(p.status).toBe('fast');
    expect(p.shotsUsed).toBe(1);
    expect(p.setting).toBeLessThan(start.setting);
    expect(p.reasons.some((r) => /No yield was logged/.test(r) && /36 g/.test(r))).toBe(true);
    // and a slow one moves it coarser
    const slow = predict(BARISTA_EXPRESS, [noYield(start.setting, 38)], null, { roastLevel: 'medium' });
    expect(slow.status).toBe('slow');
    expect(slow.setting).toBeGreaterThan(start.setting);
  });

  test('a no-yield shot carries less weight than the same shot with its yield', () => {
    const bean = { roastLevel: 'medium' } as const;
    const prior = expectedTimeAt(BARISTA_EXPRESS, [], 5, null, bean);
    const full = expectedTimeAt(BARISTA_EXPRESS, [shot(5, 19)], 5, null, bean);
    const assumed = expectedTimeAt(BARISTA_EXPRESS, [noYield(5, 19)], 5, null, bean);
    expect(full).toBeLessThan(assumed);
    expect(assumed).toBeLessThan(prior);
    expect(ENGINE_DEFAULTS.noYieldWeight).toBeGreaterThan(0);
    expect(ENGINE_DEFAULTS.noYieldWeight).toBeLessThan(1);
    // weight 0 restores the old behaviour (shot ignored)
    expect(predict(BARISTA_EXPRESS, [noYield(5, 19)], null, bean, { noYieldWeight: 0 }).shotsUsed).toBe(0);
  });

  test('mixed bag: shots with and without yields are all used; earlier assumed yields are noted', () => {
    const bean = { roastLevel: 'medium' } as const;
    const shots = [noYield(5, 20), shot(4, 24), noYield(3, 27)];
    const p = predict(BARISTA_EXPRESS, shots, null, bean);
    valid(p);
    expect(p.shotsUsed).toBe(3);
    expect(p.reasons.some((r) => /No yield was logged for the last shot/.test(r))).toBe(true);
    const q = predict(BARISTA_EXPRESS, [noYield(5, 20), shot(4, 24), shot(3, 27)], null, bean);
    expect(q.shotsUsed).toBe(3);
    expect(q.reasons.some((r) => /1 earlier shot has no yield logged/.test(r))).toBe(true);
    // all the same shots with yields: same direction, no assumed-yield reason
    const r = predict(BARISTA_EXPRESS, [shot(5, 20), shot(4, 24), shot(3, 27)], null, bean);
    expect(r.reasons.some((x) => /yield logged|No yield/.test(x))).toBe(false);
    expect(Math.sign(p.exactSetting - 3)).toBe(Math.sign(r.exactSetting - 3));
  });
});
