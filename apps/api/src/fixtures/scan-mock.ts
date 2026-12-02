import type { ScanResponse } from '@beanz/shared';

/** Fixture returned by POST /api/scan when VISION_MODE=mock. Deterministic on purpose. */
export const MOCK_SCAN: ScanResponse = {
  mode: 'mock',
  profile: {
    roaster: 'Mock Roasters',
    name: 'Ethiopia Yirgacheffe Konga',
    origin: 'Ethiopia',
    region: 'Yirgacheffe',
    altitudeM: 1950,
    variety: 'Heirloom',
    process: 'washed',
    roastLevel: 'light',
    roastDate: '2026-11-20',
    tastingNotes: ['jasmine', 'bergamot', 'peach'],
  },
  confidence: {
    roaster: 0.97,
    name: 0.93,
    origin: 0.99,
    region: 0.9,
    altitudeM: 0.72,
    variety: 0.6,
    process: 0.88,
    roastLevel: 0.55,
    roastDate: 0.81,
    tastingNotes: 0.85,
  },
  warnings: ['Mock extraction: VISION_MODE=mock, the image was not analysed.'],
};
