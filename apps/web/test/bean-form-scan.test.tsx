import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { BeanDraft } from '@beanz/shared';
import { BeanForm } from '../src/components/BeanForm';
import { isHeic } from '../src/lib/image';

const draft: BeanDraft = {
  name: 'Konga',
  roaster: 'Square Mile',
  origin: 'Ethiopia',
  region: 'Yirgacheffe',
  altitudeM: 1950,
  variety: 'Heirloom',
  process: 'washed',
  roastLevel: 'light',
  roastDate: '2026-11-20',
  tastingNotes: ['jasmine'],
  producer: 'Konga Washing Station',
  altitudeRangeM: [1800, 2100],
  species: 'arabica',
  robustaPct: 0,
  roastDegree: 78,
  roastDegreeScale: 'agtron',
  roastLevelBasis: 'stated',
  bestBeforeDate: null,
  isBlend: false,
  intendedUse: 'filter',
  netWeightG: 250,
  isDecaf: null,
};

describe('BeanForm with a scan draft', () => {
  it('shows checkThis flags with the evidence text, inside an open "More details"', () => {
    render(<BeanForm draft={draft} source="scan" submitLabel="Save bean" onSubmit={() => {}} flagged={['roastDate', 'altitudeM']} evidence={{ roastDate: 'Roasted on 20/11/26', altitudeM: '1800–2100 masl' }} />);
    expect(screen.getByTestId('bean-flag-roastDate')).toBeInTheDocument();
    expect(screen.getByTestId('bean-evidence-roastDate')).toHaveTextContent('Roasted on 20/11/26');
    expect(screen.getByTestId('bean-evidence-altitudeM')).toHaveTextContent('1800–2100 masl');
    expect(screen.queryByTestId('bean-flag-name')).toBeNull();
    expect(screen.getByTestId('bean-more')).toHaveAttribute('open');
    expect(screen.getByTestId('bean-producer')).toHaveValue('Konga Washing Station');
  });

  it('saves the scan extras as read; isDecaf null → false; an edited altitude drops the printed range', () => {
    const onSubmit = vi.fn();
    render(<BeanForm draft={draft} source="scan" submitLabel="Save bean" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByTestId('bean-altitude'), { target: { value: '2000' } });
    fireEvent.click(screen.getByTestId('bean-save'));
    const bean = onSubmit.mock.calls[0]![0];
    expect(bean).toMatchObject({ name: 'Konga', producer: 'Konga Washing Station', species: 'arabica', roastDegree: 78, roastLevelBasis: 'stated', netWeightG: 250, isDecaf: false, altitudeM: 2000, source: 'scan' });
    expect(bean.altitudeRangeM).toBeUndefined();
  });

  it('manual entry keeps "More details" collapsed', () => {
    const empty = { name: null, roaster: null, origin: null, region: null, altitudeM: null, variety: null, process: null, roastLevel: null, roastDate: null, tastingNotes: [] };
    render(<BeanForm draft={empty} source="manual" submitLabel="Save bean" onSubmit={() => {}} />);
    expect(screen.getByTestId('bean-more')).not.toHaveAttribute('open');
  });
});

describe('isHeic', () => {
  it('detects HEIC by type, name or ftyp brand, and not a JPEG', async () => {
    expect(await isHeic(new File(['x'], 'a.bin', { type: 'image/heic' }))).toBe(true);
    expect(await isHeic(new File(['x'], 'IMG_1.HEIF'))).toBe(true);
    const ftyp = new Uint8Array([0, 0, 0, 24, ...'ftypheic'.split('').map((c) => c.charCodeAt(0))]);
    expect(await isHeic(new Blob([ftyp]))).toBe(true);
    expect(await isHeic(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' }))).toBe(false);
  });
});
