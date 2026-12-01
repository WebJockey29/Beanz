// The TS port must give identical outputs to legacy/src/dialin.js.
import { beforeAll, describe, expect, test } from 'vitest';
import * as port from '../src/dialin';
import { createRng, type Rng } from '../src/eval/rng';
import { simulate, type DialInModel } from '../src/eval/simulator';
import { currentModel } from '../src/eval/scenarios';

// Imported by relative path at runtime; untyped on purpose (it is plain JS).
type AnyFn = (...args: unknown[]) => unknown;
type Legacy = Record<
  | 'normalisedTime'
  | 'learnFromHistory'
  | 'startingSetting'
  | 'targetTime'
  | 'fitBag'
  | 'predictTime'
  | 'predictionLog'
  | 'recommend',
  AnyFn
> & { DEFAULTS: unknown };
let legacy: Legacy;
beforeAll(async () => {
  const url = new URL('../../../legacy/src/dialin.js', import.meta.url).href;
  legacy = (await import(/* @vite-ignore */ url)) as Legacy;
});

const ROASTS = ['light', 'medium', 'dark', undefined, 'unknown'] as const;
const TASTES = ['sour', 'bitter', 'balanced', undefined, undefined, 'great'] as const;

function randomShot(rng: Rng): port.LegacyShot {
  const r = rng.next();
  const shot: port.LegacyShot = {
    setting: rng.next() < 0.1 ? Math.round(rng.uniform(-2, 20)) : Math.round(rng.uniform(1, 16)),
    time: r < 0.05 ? 0 : r < 0.08 ? null : rng.uniform(5, 60),
    yield: r > 0.97 ? 0 : rng.uniform(15, 60),
  };
  if (rng.next() < 0.8) shot.dose = rng.next() < 0.8 ? 18 : rng.uniform(14, 22);
  const taste = rng.pick(TASTES);
  if (taste) shot.taste = taste;
  return shot;
}

function randomBag(rng: Rng): port.LegacyBag {
  const n = Math.floor(rng.uniform(0, 9));
  return { roast: rng.pick(ROASTS), shots: Array.from({ length: n }, () => randomShot(rng)) };
}

const OPTION_SETS: Array<Partial<port.DialInOptions> | undefined> = [
  undefined,
  { secondsPerStep: 5, recencyHalfLife: 1 },
  { minSetting: 0, maxSetting: 40, dose: 20, ratio: 2.5, timeMin: 22, timeMax: 32, robustCutoff: 2 },
];

describe('TS port is output-identical to legacy/src/dialin.js', () => {
  test('DEFAULTS match', () => {
    expect({ ...port.DEFAULTS }).toStrictEqual(legacy.DEFAULTS);
  });

  test.each(OPTION_SETS.map((o, i) => [i, o] as const))('random histories, option set %i', (_i, opts) => {
    const rng = createRng(1234 + _i);
    let compared = 0;
    for (let trial = 0; trial < 300; trial++) {
      const past = Array.from({ length: Math.floor(rng.uniform(0, 5)) }, () => randomBag(rng));
      const bag = randomBag(rng);
      const shots = bag.shots ?? [];

      const hPort = port.learnFromHistory(past, opts);
      const hLegacy = legacy.learnFromHistory(past, opts);
      expect(hPort).toStrictEqual(hLegacy);

      for (const h of [undefined, hPort]) {
        expect(port.recommend(shots, h, opts)).toStrictEqual(legacy.recommend(shots, h, opts));
        expect(port.predictionLog(shots, h, opts)).toStrictEqual(legacy.predictionLog(shots, h, opts));
        const fp = port.fitBag(shots, h, opts);
        expect(fp).toStrictEqual(legacy.fitBag(shots, h, opts));
        if (fp) expect(port.predictTime(fp, 7)).toBe(legacy.predictTime(fp, 7));
        expect(port.startingSetting(bag.roast, h, opts)).toBe(legacy.startingSetting(bag.roast, h, opts));
        for (const t of TASTES) expect(port.targetTime(t, h, opts)).toBe(legacy.targetTime(t, h, opts));
      }
      for (const s of shots) expect(port.normalisedTime(s, opts)).toBe(legacy.normalisedTime(s, opts));
      compared++;
    }
    expect(compared).toBe(300);
  });

  test('closed-loop simulation gives identical trajectories and metrics', () => {
    const legacyModel: DialInModel = {
      learnFromHistory: (b) => legacy.learnFromHistory(b),
      startingSetting: (r, h) => legacy.startingSetting(r, h) as number,
      recommend: (s, h) => legacy.recommend(s, h) as ReturnType<DialInModel['recommend']>,
      fitBag: (s, h) => legacy.fitBag(s, h) as ReturnType<DialInModel['fitBag']>,
      predictTime: (f, s) => legacy.predictTime(f, s) as number,
    };
    for (const config of [{ seed: 7, users: 20 }, { seed: 8, users: 20, noiseSd: 2.5, channelProb: 0.2 }]) {
      expect(simulate(currentModel, config)).toStrictEqual(simulate(legacyModel, config));
    }
  });
});
