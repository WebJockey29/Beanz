import { expect, test } from '@playwright/test';
import { recommend, startingSetting, type LegacyShot } from '@beanz/model';
// The eval harness is not part of the package's public exports; import it by path (read-only use).
import { runScenarios } from '../../packages/model/src/eval/scenarios';
import type { Metrics } from '../../packages/model/src/eval/metrics';

/**
 * Model behaviour (no browser). Two parts:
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
