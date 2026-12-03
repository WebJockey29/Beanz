// Opt-in live check against the real Claude API (costs a few cents):
//   LIVE_VISION=1 ANTHROPIC_API_KEY=sk-ant-… npm test -w @beanz/api -- scan-live
// Skipped unless both are set. Uses the synthetic bag label from e2e/fixtures.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScanResponse } from '@beanz/shared';
import { DEFAULT_VISION_MODEL } from '../src/config';
import { useTestApp } from './helpers';

const key = process.env.ANTHROPIC_API_KEY;
const live = process.env.LIVE_VISION === '1' && !!key;

describe.skipIf(!live)('POST /api/scan against the live Claude API', () => {
  const t = useTestApp({
    visionMode: 'claude',
    anthropicApiKey: key,
    visionModel: process.env.VISION_MODEL || DEFAULT_VISION_MODEL,
    visionTimeoutMs: 60_000,
    scanDailyLimit: 10,
  });

  it('reads the synthetic bag label', { timeout: 150_000 }, async () => {
    const jpeg = readFileSync(new URL('../../../e2e/fixtures/bag-synthetic.jpg', import.meta.url));
    const form = new FormData();
    form.append('image', new Blob([jpeg], { type: 'image/jpeg' }), 'bag.jpg');
    const res = await t.app.request('/api/scan', { method: 'POST', body: form });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    const scan = ScanResponse.parse(body);
    expect(scan.mode).toBe('claude');
    console.log('[live scan]', JSON.stringify(scan, null, 2));
    expect(Object.values(scan.profile).some((v) => v !== null && !(Array.isArray(v) && v.length === 0))).toBe(true);
  });
});
