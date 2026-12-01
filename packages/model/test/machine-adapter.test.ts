import { describe, expect, test } from 'vitest';
import { PredictionResult } from '../../shared/src/prediction';
import {
  BARISTA_EXPRESS,
  DEFAULTS,
  learnFromHistory,
  legacyOptionsForMachine,
  machineConfigFromLegacyOptions,
  recommend,
  startingPredictionResult,
  toPredictionResult,
  type MachineConfig,
} from '../src/index';

describe('legacyOptionsForMachine', () => {
  test('is the identity for the Barista Express', () => {
    const { options, caveats } = legacyOptionsForMachine(BARISTA_EXPRESS);
    expect(caveats).toEqual([]);
    for (const [key, value] of Object.entries(options)) {
      expect(value).toBeCloseTo(DEFAULTS[key as keyof typeof DEFAULTS], 12);
    }
    const shots = [{ setting: 6, dose: 18, time: 18, yield: 36 }];
    expect(recommend(shots, null, options)).toEqual(recommend(shots));
  });

  test('scales the k prior and start onto another scale, and lists caveats', () => {
    const niche: MachineConfig = {
      ...BARISTA_EXPRESS,
      scaleMin: 0,
      scaleMax: 50,
      step: 0.5,
      stepped: false,
      secondaryAdjustment: null,
      targetTimeMin: 27,
      targetTimeMax: 33,
    };
    const { options, caveats } = legacyOptionsForMachine(niche);
    expect(options.secondsPerStep).toBeCloseTo(0.9); // 45 s per full scale / 50 units
    expect(options.defaultStart).toBeCloseTo((4 / 15) * 50);
    expect(options).toMatchObject({ minSetting: 0, maxSetting: 50, timeMin: 27, timeMax: 33 });
    expect(caveats).toHaveLength(3);
  });

  test('round-trips through machineConfigFromLegacyOptions', () => {
    expect(machineConfigFromLegacyOptions()).toEqual(BARISTA_EXPRESS);
    const m = machineConfigFromLegacyOptions({ minSetting: 2, maxSetting: 30, dose: 20 });
    expect(legacyOptionsForMachine(m).options).toMatchObject({ minSetting: 2, maxSetting: 30, dose: 20 });
  });
});

describe('PredictionResult adapters', () => {
  test('fast shot maps to a valid PredictionResult', () => {
    const rec = recommend([{ setting: 6, dose: 18, time: 18, yield: 36 }])!;
    const p = toPredictionResult(rec);
    expect(PredictionResult.parse(p)).toEqual(p);
    expect(p.setting).toBe(3);
    expect(p.range[0]).toBeLessThanOrEqual(3);
    expect(p.range[1]).toBeGreaterThanOrEqual(3);
    expect(p.reasons[0]).toMatch(/9.5 s fast/);
    expect(p.confidence).toBe(0.2);
  });

  test('dialed and edge-of-scale results stay in range and valid', () => {
    for (const shots of [
      [{ setting: 5, time: 27, yield: 36, taste: 'balanced' as const }],
      [{ setting: 1, time: 10, yield: 36 }],
      [{ setting: 16, time: 80, yield: 36 }],
    ]) {
      const p = toPredictionResult(recommend(shots)!);
      expect(PredictionResult.safeParse(p).success).toBe(true);
      expect(p.range[0]).toBeGreaterThanOrEqual(1);
      expect(p.range[1]).toBeLessThanOrEqual(16);
    }
  });

  test('starting prediction uses learned per-roast starts when available', () => {
    expect(startingPredictionResult('dark')).toMatchObject({ setting: 6, range: [5, 7], expectedTime: 27.5 });
    const h = learnFromHistory([{ roast: 'light', shots: [{ setting: 2, time: 27, yield: 36 }] }]);
    const p = startingPredictionResult('light', h);
    expect(p.setting).toBe(2);
    expect(p.reasons[0]).toMatch(/previous light bags/);
    expect(PredictionResult.safeParse(startingPredictionResult(null)).success).toBe(true);
  });
});
