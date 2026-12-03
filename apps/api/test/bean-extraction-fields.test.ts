// Extraction v1 fields on Bean (migration 0005) and the scan → ScanResponse mapping.
import { describe, expect, it } from 'vitest';
import { BEAN_EXTRACTION } from '@beanz/model';
import { toScanResponse } from '../src/routes/scan';
import { SPECIALTY } from '../../../packages/model/test/fixtures/extraction';
import { useTestApp } from './helpers';

describe('Bean extraction v1 fields', () => {
  const t = useTestApp();

  it('stores and returns them; absent fields come back null', async () => {
    const full = await t.api.beans.create({
      name: 'Konga',
      producer: 'Konga Washing Station',
      altitudeRangeM: [1800, 2100],
      species: 'arabica',
      robustaPct: 0,
      roastDegree: 78,
      roastDegreeScale: 'agtron',
      roastLevelBasis: 'stated',
      bestBeforeDate: '2027-05-20',
      isBlend: false,
      intendedUse: 'filter',
      netWeightG: 250,
    });
    expect(await t.api.beans.get(full.id)).toMatchObject({
      producer: 'Konga Washing Station',
      altitudeRangeM: [1800, 2100],
      species: 'arabica',
      roastDegree: 78,
      intendedUse: 'filter',
      netWeightG: 250,
      isDecaf: false,
    });
    const bare = await t.api.beans.create({ name: 'Plain' });
    expect(bare).toMatchObject({ producer: null, altitudeRangeM: null, species: null, isBlend: null, netWeightG: null });
  });

  it('rejects an inverted altitude range', async () => {
    await expect(t.api.beans.create({ name: 'x', altitudeRangeM: [2100, 1800] })).rejects.toMatchObject({ status: 400 });
  });
});

describe('toScanResponse', () => {
  const x = BEAN_EXTRACTION.normalise(SPECIALTY, { today: '2026-12-02' });

  it('flattens extras into profile/confidence and keeps evidence + checkThis', () => {
    const r = toScanResponse(x);
    expect(Object.keys(r.confidence).sort()).toEqual(Object.keys(r.profile).sort());
    expect(r.profile.producer).toBe('Konga Washing Station');
    expect(r.evidence).toEqual(x.evidence);
    expect(r.checkThis).toEqual(x.checkThis);
  });

  it('drops a field that breaks the contract instead of failing the scan', () => {
    const r = toScanResponse({ ...x, extras: { ...x.extras, netWeightG: 0 } });
    expect(r.profile.netWeightG).toBeNull();
    expect(r.confidence.netWeightG).toBe(0);
    expect(r.warnings.at(-1)).toMatch(/netWeightG/);
  });
});
