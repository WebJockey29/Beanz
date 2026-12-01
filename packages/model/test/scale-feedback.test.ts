import { describe, expect, test } from 'vitest';
import {
  BARISTA_EXPRESS,
  beanPrior,
  daysSince,
  DEFAULTS,
  fromU,
  interpretFeedback,
  resolution,
  settingLabel,
  snapDown,
  snapSetting,
  snapUp,
  stepsPerScale,
  toU,
  type MachineConfig,
} from '../src/index';
import { BARISTA_EXPRESS_PRESET } from '../../shared/src/presets';

const STEPLESS: MachineConfig = { ...BARISTA_EXPRESS, scaleMin: 0, scaleMax: 40, step: 0.5, stepped: false, secondaryAdjustment: null };
const W = { min: 25, max: 30 };

describe('BARISTA_EXPRESS preset', () => {
  test('derives from the shared preset and matches the legacy assumptions', () => {
    const m = BARISTA_EXPRESS_PRESET.machine;
    expect(BARISTA_EXPRESS).toMatchObject({ scaleMin: m.scaleMin, scaleMax: m.scaleMax, defaultDose: m.defaultDose });
    expect(BARISTA_EXPRESS).toMatchObject({
      scaleMin: DEFAULTS.minSetting,
      scaleMax: DEFAULTS.maxSetting,
      step: 1,
      stepped: true,
      defaultDose: DEFAULTS.dose,
      defaultRatio: DEFAULTS.ratio,
      targetTimeMin: DEFAULTS.timeMin,
      targetTimeMax: DEFAULTS.timeMax,
    });
    expect(BARISTA_EXPRESS.secondaryAdjustment).toEqual({ name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 });
  });
});

describe('scale', () => {
  test('normalises to u and back', () => {
    expect(toU(BARISTA_EXPRESS, 1)).toBe(0);
    expect(toU(BARISTA_EXPRESS, 16)).toBe(1);
    expect(fromU(BARISTA_EXPRESS, toU(BARISTA_EXPRESS, 5))).toBeCloseTo(5, 12);
    expect(stepsPerScale(BARISTA_EXPRESS)).toBe(15);
  });

  test('stepped snaps to whole steps and clamps; stepless to half a marking', () => {
    expect(snapSetting(BARISTA_EXPRESS, 4.6)).toBe(5);
    expect(snapSetting(BARISTA_EXPRESS, -3)).toBe(1);
    expect(snapSetting(BARISTA_EXPRESS, 99)).toBe(16);
    expect(snapSetting(BARISTA_EXPRESS, NaN)).toBe(1);
    expect(resolution(STEPLESS)).toBe(0.25);
    expect(snapSetting(STEPLESS, 10.13)).toBe(10.25);
    expect(snapSetting(STEPLESS, 10.1)).toBe(10);
    expect(snapDown(BARISTA_EXPRESS, 4.99)).toBe(4);
    expect(snapUp(BARISTA_EXPRESS, 4.01)).toBe(5);
    expect(snapUp(BARISTA_EXPRESS, 5)).toBe(5);
  });

  test('odd steps: max that is not on the grid is never exceeded', () => {
    const m = { ...BARISTA_EXPRESS, scaleMin: 0, scaleMax: 10, step: 3 };
    expect(snapSetting(m, 10)).toBe(9);
    expect(snapUp(m, 9.5)).toBe(9);
  });

  test('labelled scale', () => {
    const m = { ...BARISTA_EXPRESS, scaleMin: 0, scaleMax: 2, step: 1, scaleLabels: ['fine', 'mid', 'coarse'] };
    expect(settingLabel(m, 1.2)).toBe('mid');
    expect(settingLabel(BARISTA_EXPRESS, 5)).toBe('5');
  });
});

describe('feedback mapping', () => {
  test('sour/bitter shift the target only when the time does not already explain them', () => {
    expect(interpretFeedback({ feedbackTags: ['sour'] }, 27, W).targetShift).toBe(1.5);
    expect(interpretFeedback({ feedbackTags: ['sour'] }, 20, W).targetShift).toBe(0);
    expect(interpretFeedback({ feedbackTags: ['bitter'] }, 27, W).targetShift).toBe(-1.5);
    expect(interpretFeedback({ feedbackTags: ['bitter'] }, 35, W).targetShift).toBe(0);
    expect(interpretFeedback({ feedbackTags: ['sour', 'bitter'] }, 27, W).targetShift).toBe(0);
    expect(interpretFeedback({ feedbackTags: ['sour', 'watery'] }, 27, W).targetShift).toBe(2); // capped
  });

  test('channeling down-weights; contradicting time tags are flagged', () => {
    const ch = interpretFeedback({ feedbackTags: ['channeling'] }, 18, W);
    expect(ch).toMatchObject({ channeled: true, weight: 0.2, tasteOk: false });
    const bad = interpretFeedback({ feedbackTags: ['too_fast'] }, 35, W);
    expect(bad).toMatchObject({ inconsistent: true, weight: 0.5 });
    expect(interpretFeedback({ feedbackTags: ['too_fast'] }, 20, W).inconsistent).toBe(false);
  });

  test('great and ratings feed the preference; low rating is not ok', () => {
    expect(interpretFeedback({ feedbackTags: ['great'] }, 28, W)).toMatchObject({ tasteOk: true, preference: { time: 28, weight: 1 } });
    expect(interpretFeedback({ rating: 4 }, 28, W).preference).toEqual({ time: 28, weight: 0.5 });
    expect(interpretFeedback({ rating: 2 }, 28, W).tasteOk).toBe(false);
    expect(interpretFeedback({ feedbackTags: ['bitter'], rating: 5 }, 28, W).tasteOk).toBe(false);
    expect(interpretFeedback({}, 28, W)).toMatchObject({ tasteOk: null, preference: null, weight: 1, targetShift: 0 });
    expect(interpretFeedback({ feedbackTags: ['sour'] }, null, W).preference).toBeNull();
  });
});

describe('bean prior', () => {
  test('roast direction (light finer), wide unknowns, fresh beans noisier', () => {
    const light = beanPrior({ roastLevel: 'light' });
    const dark = beanPrior({ roastLevel: 'dark' });
    expect(light.meanU).toBeCloseTo(-1 / 15);
    expect(dark.meanU).toBeCloseTo(1 / 15);
    expect(light.varU).toBeCloseTo(1.5 ** 2 / 225);
    expect(beanPrior(null)).toMatchObject({ meanU: 0, noiseMult: 1, roast: null });
    const fresh = beanPrior({ roastLevel: 'dark', daysSinceRoast: 3 });
    expect(fresh.noiseMult).toBe(1.5);
    expect(fresh.varU).toBeGreaterThan(beanPrior({ roastLevel: 'light', daysSinceRoast: 3 }).varU);
    expect(beanPrior({ roastLevel: 'medium', daysSinceRoast: 40 }).meanU).toBeCloseTo(-0.5 / 15);
    expect(beanPrior({ process: 'natural' }).meanU).toBeCloseTo(0.3 / 15);
    expect(beanPrior({ isDecaf: true }).meanU).toBe(0);
    expect(beanPrior({ frozen: true }).meanU).toBeLessThan(0);
  });

  test('days since roast from dates', () => {
    expect(daysSince('2026-11-20', '2026-12-01T08:00:00Z')).toBe(11);
    expect(daysSince(null, '2026-12-01T08:00:00Z')).toBeNull();
    expect(daysSince('nope', '2026-12-01T08:00:00Z')).toBeNull();
    expect(beanPrior({ roastDate: '2026-11-29' }, '2026-12-01T08:00:00Z').daysSinceRoast).toBe(2);
  });
});
