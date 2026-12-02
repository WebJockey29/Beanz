import { expect, test } from '@playwright/test';
import { BARISTA_EXPRESS, predict, recommend, startingSetting, type LegacyShot } from '@beanz/model';
// The eval harness is not part of the package's public exports; import it by path (read-only use).
import { runScenarios } from '../../packages/model/src/eval/scenarios';
import { COMPARE_SCENARIOS, runComparison, STEPLESS_40 } from '../../packages/model/src/eval/compare';
import { CANDIDATES } from '../../packages/model/src/eval/candidates';
import type { Metrics } from '../../packages/model/src/eval/metrics';

/**
 * Model behaviour (no browser). Three parts:
 *  0. (v1.1, the default `predict()`) direction, scale and edge behaviour, plus a simulator guard
 *     against the docs/MODEL.md §4.3 table for candidate C.
 *  1. Direction: feedback moves the next setting the right way.
 *  2. Learning does not regress: the closed-loop simulator must stay at or better than the
 *     Phase 0 baseline in docs/MODEL.md §2 (seed 1, 200 users), within its stated ±0.05 noise.
 */

const shot = (setting: number, time: number, taste?: LegacyShot['taste']): LegacyShot => ({ setting, dose: 18, time, yield: 36, taste });

test.describe('direction of the next recommendation', () => {
  test('too fast → finer (lower setting)', () => {
    const r = recommend([shot(5, 18, 'sour')])!;
    expect(r.status).toBe('fast');
    expect(r.setting).toBeLessThan(5);
  });

  test('too slow → coarser (higher setting)', () => {
    const r = recommend([shot(5, 38, 'bitter')])!;
    expect(r.status).toBe('slow');
    expect(r.setting).toBeGreaterThan(5);
  });

  test('in window and balanced → keep the setting', () => {
    const r = recommend([shot(5, 27, 'balanced')])!;
    expect(r.status).toBe('dialed');
    expect(r.setting).toBe(5);
  });

  test('sour but in time nudges finer than bitter but in time', () => {
    const sour = recommend([shot(6, 26, 'sour')])!;
    const bitter = recommend([shot(6, 29, 'bitter')])!;
    expect(sour.targetTime).toBeGreaterThan(bitter.targetTime);
  });

  test('two fast shots in a row keep moving finer', () => {
    const first = recommend([shot(8, 15)])!;
    const second = recommend([shot(8, 15), shot(first.setting, 20)])!;
    expect(first.setting).toBeLessThan(8);
    expect(second.setting).toBeLessThan(first.setting);
  });

  test('starting setting orders light < medium < dark (finer for lighter roasts)', () => {
    expect(startingSetting('light')).toBeLessThan(startingSetting('medium'));
    expect(startingSetting('medium')).toBeLessThan(startingSetting('dark'));
    expect(startingSetting('medium')).toBe(5);
  });

  test('settings stay inside the Barista Express 1–16 scale', () => {
    expect(recommend([shot(1, 8)])!.setting).toBeGreaterThanOrEqual(1);
    expect(recommend([shot(16, 80)])!.setting).toBeLessThanOrEqual(16);
  });
});

test.describe('closed-loop simulator vs the Phase 0 baseline', () => {
  test.setTimeout(120_000);

  // docs/MODEL.md §2 baseline (seed 1, 200 users × 6 bags × 10 shots).
  const BASELINE: Record<string, Pick<Metrics, 'shotsToDialInMean' | 'dialedWithin3' | 'timeMae' | 'settingMaeStart' | 'settingMaeAll'>> = {
    'realistic (default)': { shotsToDialInMean: 2.14, dialedWithin3: 0.88, timeMae: 1.59, settingMaeStart: 1.13, settingMaeAll: 0.43 },
    'noisy (σ 2 s, 15 % channeling)': { shotsToDialInMean: 2.79, dialedWithin3: 0.73, timeMae: 3.19, settingMaeStart: 1.23, settingMaeAll: 0.65 },
    'wide k (1–8 s/step)': { shotsToDialInMean: 2.43, dialedWithin3: 0.83, timeMae: 1.71, settingMaeStart: 1.13, settingMaeAll: 0.44 },
  };
  const TOL = 0.05;

  test('shots-to-dial-in and errors do not regress; history helps', async ({}, testInfo) => {
    const rows = new Map(runScenarios(undefined, { seed: 1, users: 200 }));
    const fmt = (m: Metrics) =>
      `dial-in mean ${m.shotsToDialInMean.toFixed(2)} median ${m.shotsToDialInMedian} p90 ${m.shotsToDialInP90.toFixed(1)} ≤3 ${(m.dialedWithin3 * 100).toFixed(0)}% ` +
      `timeMAE ${m.timeMae.toFixed(2)} settingMAE 1st ${m.settingMaeStart.toFixed(2)} 2+ ${m.settingMaeAll.toFixed(2)}`;
    const report = [...rows].map(([k, m]) => `${k}: ${fmt(m)}`).join('\n');
    console.log(`[model] simulator (seed 1, 200 users)\n${report}`);
    await testInfo.attach('model-eval.txt', { body: report, contentType: 'text/plain' });

    for (const [label, base] of Object.entries(BASELINE)) {
      const m = rows.get(label);
      expect(m, label).toBeDefined();
      expect.soft(m!.shotsToDialInMean, `${label} shots→dial-in mean`).toBeLessThanOrEqual(base.shotsToDialInMean + TOL);
      expect.soft(m!.dialedWithin3, `${label} dialled within 3`).toBeGreaterThanOrEqual(base.dialedWithin3 - 0.02);
      expect.soft(m!.timeMae, `${label} time MAE`).toBeLessThanOrEqual(base.timeMae + TOL);
      expect.soft(m!.settingMaeStart, `${label} first-shot setting MAE`).toBeLessThanOrEqual(base.settingMaeStart + TOL);
      expect.soft(m!.settingMaeAll, `${label} setting MAE 2+`).toBeLessThanOrEqual(base.settingMaeAll + TOL);
    }

    // Learning across bags: history on beats history off, later bags beat the first bag.
    const on = rows.get('realistic (default)')!;
    const off = rows.get('ablation: history off')!;
    const first = rows.get('realistic, 1st bag (no history)')!;
    const later = rows.get('realistic, bags 4+')!;
    expect.soft(on.shotsToDialInMean, 'history reduces shots→dial-in').toBeLessThan(off.shotsToDialInMean);
    expect.soft(on.settingMaeStart, 'history improves the first shot').toBeLessThan(off.settingMaeStart);
    expect.soft(later.settingMaeStart, 'bags 4+ start closer than bag 1').toBeLessThan(first.settingMaeStart);
    // Learning within a bag: after the first shot, the setting gets much closer to ideal.
    expect.soft(on.settingMaeAll, 'within-bag learning').toBeLessThan(on.settingMaeStart / 2);
  });
});

// ---------------------------------------------------------------------------------------------
// Model v1.1 (default since Phase 1): predict() on any grind scale.

type V11Shot = Parameters<typeof predict>[1][number];
const AS_OF = '2026-12-01T09:00:00.000Z';
const v11 = (grindSetting: number, timeS: number, feedbackTags: string[] = [], yieldG: number | null = 36, min = 0): V11Shot =>
  ({ grindSetting, doseG: 18, timeS, yieldG, feedbackTags, rating: null, pulledAt: `2026-12-01T08:${String(min).padStart(2, '0')}:00.000Z` }) as V11Shot;

test.describe('v1.1 predict(): direction and scale', () => {
  test('no shots: medium-roast start at 5 on the Barista Express, status start', () => {
    const p = predict(BARISTA_EXPRESS, [], undefined, null, { asOf: AS_OF });
    expect(p.status).toBe('start');
    expect(p.setting).toBe(5);
    expect(p.confidence).toBeGreaterThan(0);
    expect(p.confidence).toBeLessThan(0.5);
  });

  test('too fast + sour → finer; too slow + bitter → coarser; with reasons', () => {
    const fast = predict(BARISTA_EXPRESS, [v11(5, 20, ['too_fast', 'sour'])], undefined, null, { asOf: AS_OF });
    expect(fast.status).toBe('fast');
    expect(fast.setting).toBeLessThan(5);
    expect(fast.reasons[0]).toMatch(/fast/);
    const slow = predict(BARISTA_EXPRESS, [v11(5, 36, ['too_slow', 'bitter'])], undefined, null, { asOf: AS_OF });
    expect(slow.status).toBe('slow');
    expect(slow.setting).toBeGreaterThan(5);
  });

  test('in the window and great → keep the setting (dialed)', () => {
    const p = predict(BARISTA_EXPRESS, [v11(5, 27.5, ['great'])], undefined, null, { asOf: AS_OF });
    expect(p.status).toBe('dialed');
    expect(p.setting).toBe(5);
  });

  test('the step from one shot is capped at ±4 steps', () => {
    const p = predict(BARISTA_EXPRESS, [v11(10, 8, ['too_fast'])], undefined, null, { asOf: AS_OF });
    expect(p.setting).toBeGreaterThanOrEqual(6);
    expect(p.setting).toBeLessThan(10);
  });

  test('19 s at 4 (screenshot case): one shot lands on the finest setting 1, about 3–4 steps finer', () => {
    const p = predict(BARISTA_EXPRESS, [v11(4, 19, ['too_fast', 'sour'])], undefined, null, { asOf: AS_OF });
    expect(p.setting).toBe(1);
    expect(p.secondsPerStep).toBeGreaterThanOrEqual(2);
    expect(p.secondsPerStep).toBeLessThanOrEqual(4);
    expect(4 - (p.exactSetting as number)).toBeGreaterThan(2.5);
    expect(4 - (p.exactSetting as number)).toBeLessThanOrEqual(4);
  });

  test('still fast at the finest setting → suggests the inner burr (machine has one), else a dose hint', () => {
    const shots = [v11(4, 19, ['too_fast'], 36, 0), v11(1, 21, ['too_fast'], 36, 1)];
    const p = predict(BARISTA_EXPRESS, shots, undefined, null, { asOf: AS_OF });
    expect(p.setting).toBe(1);
    expect(p.reasons.join(' ')).toMatch(/Move the inner burr one step finer/);
    const noBurr = predict({ ...BARISTA_EXPRESS, secondaryAdjustment: null }, shots, undefined, null, { asOf: AS_OF });
    expect(noBurr.reasons.join(' ')).toMatch(/higher dose/);
  });

  test('stepless 0–40 (step 0.5): settings stay on the scale and snap to half a marking', () => {
    let shots: V11Shot[] = [];
    let p = predict(STEPLESS_40, shots, undefined, null, { asOf: AS_OF });
    for (let i = 0; i < 6; i++) {
      expect(p.setting).toBeGreaterThanOrEqual(0);
      expect(p.setting).toBeLessThanOrEqual(40);
      expect(Number.isInteger(p.setting / 0.25), `${p.setting} on a 0.25 grid`).toBe(true);
      const prev = p.setting;
      shots = [...shots, v11(prev, i % 2 ? 36 : 18, [], 36, i)];
      p = predict(STEPLESS_40, shots, undefined, null, { asOf: AS_OF });
      if (i % 2 === 0) expect(p.setting, 'fast → finer').toBeLessThan(prev);
    }
  });

  test('a shot with time but no yield still informs the next setting (at reduced weight)', () => {
    // Fixed (was bug 1): a missing yield is assumed to be the target (dose × ratio) and the shot
    // counts at half weight, so it moves the setting the same way, but no further than the same
    // shot with a weighed yield.
    const noYield = predict(BARISTA_EXPRESS, [v11(5, 19, ['too_fast'], null)], undefined, null, { asOf: AS_OF });
    expect(noYield.status).toBe('fast');
    expect(noYield.shotsUsed).toBe(1);
    expect(noYield.setting).toBeLessThan(5);
    const weighed = predict(BARISTA_EXPRESS, [v11(5, 19, ['too_fast'], 36)], undefined, null, { asOf: AS_OF });
    expect(weighed.setting).toBeLessThanOrEqual(noYield.setting);
    // Slow without a yield moves coarser.
    const slow = predict(BARISTA_EXPRESS, [v11(5, 40, ['too_slow'], null)], undefined, null, { asOf: AS_OF });
    expect(slow.status).toBe('slow');
    expect(slow.setting).toBeGreaterThan(5);
  });
});

test.describe('v1.1 closed-loop simulator vs docs/MODEL.md §4.3 (candidate C)', () => {
  test.setTimeout(180_000);
  // docs/MODEL.md §4.3, seed 1, 200 users × 6 bags × 10 shots, row "C v1.1 linear (adopted)".
  const DOC: Record<string, { mean: number; within3: number; timeMae: number; mae1: number; mae2: number }> = {
    'Barista Express · realistic truth': { mean: 2.09, within3: 0.89, timeMae: 1.86, mae1: 1.16, mae2: 0.51 },
    'Barista Express · linear truth': { mean: 1.97, within3: 0.91, timeMae: 1.54, mae1: 1.08, mae2: 0.38 },
    'Barista Express · realistic, noisy (CV and channeling ×2)': { mean: 2.76, within3: 0.72, timeMae: 3.44, mae1: 1.21, mae2: 0.69 },
    'Barista Express · realistic, inner burr re-zeroed from bag 4': { mean: 2.16, within3: 0.87, timeMae: 1.88, mae1: 1.2, mae2: 0.52 },
    'Stepless 0–40 · realistic truth': { mean: 2.0, within3: 0.91, timeMae: 1.79, mae1: 1.14, mae2: 0.39 },
    'Stepped 1–30 · realistic truth': { mean: 2.02, within3: 0.9, timeMae: 1.8, mae1: 1.14, mae2: 0.43 },
  };
  const TOL = 0.05;

  test('v1.1 keeps shots-to-dial-in at or below the documented values and beats legacy', async ({}, testInfo) => {
    const C = CANDIDATES.find((c) => c.name.startsWith('C v1.1'))!;
    const A = CANDIDATES.find((c) => c.name.startsWith('A legacy'))!;
    const scenarios = COMPARE_SCENARIOS.filter((s) => s.label in DOC);
    expect(scenarios).toHaveLength(Object.keys(DOC).length);
    const rows = runComparison({ seed: 1, users: 200 }, scenarios, [A, C]);
    const report = rows
      .map((r) => `${r.scenario} | ${r.candidate}: mean ${r.metrics.shotsToDialInMean.toFixed(2)} ≤3 ${(r.metrics.dialedWithin3 * 100).toFixed(0)}% timeMAE ${r.metrics.timeMae.toFixed(2)} MAE1 ${r.metrics.settingMaeStart.toFixed(2)} MAE2+ ${r.metrics.settingMaeAll.toFixed(2)}`)
      .join('\n');
    console.log(`[model v1.1] comparison (seed 1, 200 users)\n${report}`);
    await testInfo.attach('model-v11-eval.txt', { body: report, contentType: 'text/plain' });

    for (const [label, doc] of Object.entries(DOC)) {
      const c = rows.find((r) => r.scenario === label && r.candidate === C.name)!.metrics;
      const a = rows.find((r) => r.scenario === label && r.candidate === A.name)!.metrics;
      expect.soft(c.shotsToDialInMean, `${label}: shots→dial-in`).toBeLessThanOrEqual(doc.mean + TOL);
      expect.soft(c.dialedWithin3, `${label}: dialled within 3`).toBeGreaterThanOrEqual(doc.within3 - 0.02);
      expect.soft(c.timeMae, `${label}: time MAE`).toBeLessThanOrEqual(doc.timeMae + TOL);
      expect.soft(c.settingMaeStart, `${label}: first-shot MAE`).toBeLessThanOrEqual(doc.mae1 + TOL);
      expect.soft(c.settingMaeAll, `${label}: setting MAE 2+`).toBeLessThanOrEqual(doc.mae2 + TOL);
      expect.soft(c.shotsToDialInMean, `${label}: v1.1 beats legacy on shots→dial-in`).toBeLessThan(a.shotsToDialInMean);
    }
  });
});
