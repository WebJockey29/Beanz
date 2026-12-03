import { describe, expect, it } from 'vitest';
import { ScanResponse } from '@beanz/shared';
import { errorOf, useTestApp } from './helpers';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);

function upload(bytes: Uint8Array, type: string, field = 'image') {
  const form = new FormData();
  form.append(field, new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), 'label.jpg');
  return { method: 'POST', body: form };
}

describe('POST /api/scan (mock mode)', () => {
  const t = useTestApp({ scanMaxBytes: 1024 });

  it('returns the fixture profile with per-field confidence', async () => {
    const res = await t.app.request('/api/scan', upload(JPEG, 'image/jpeg'));
    expect(res.status).toBe(200);
    const body = ScanResponse.parse(await res.json());
    expect(body.mode).toBe('mock');
    expect(body.profile.origin).toBe('Ethiopia');
    for (const key of Object.keys(body.profile)) expect(body.confidence[key]).toBeTypeOf('number');
  });

  it('works through the typed client', async () => {
    const r = await t.api.scan(new Blob([JPEG as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
    expect(r.profile.process).toBe('washed');
  });

  it('rejects a missing image field', async () => {
    const res = await t.app.request('/api/scan', upload(JPEG, 'image/jpeg', 'photo'));
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('validation_error');
  });

  it('rejects non-images and spoofed MIME types (415)', async () => {
    const text = new TextEncoder().encode('definitely not a jpeg');
    for (const [bytes, type] of [
      [text, 'image/jpeg'],
      [JPEG, 'application/pdf'],
    ] as const) {
      const res = await t.app.request('/api/scan', upload(bytes, type));
      expect(res.status).toBe(415);
      expect((await errorOf(res)).code).toBe('unsupported_media_type');
    }
  });

  it('rejects JSON bodies (415)', async () => {
    const res = await t.app.request('/api/scan', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(415);
  });

  it('caps the image size (413)', async () => {
    const big = new Uint8Array(4096);
    big.set(JPEG);
    const res = await t.app.request('/api/scan', upload(big, 'image/jpeg'));
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe('payload_too_large');
  });
});

describe('POST /api/scan (claude mode, no API key)', () => {
  const t = useTestApp({ visionMode: 'claude', anthropicApiKey: undefined });
  it('answers 503 scan_not_configured instead of faking a result', async () => {
    const res = await t.app.request('/api/scan', upload(JPEG, 'image/jpeg'));
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('scan_not_configured');
  });
  it('health reports scanReady=false', async () => {
    const res = await t.app.request('/api/health');
    expect(await res.json()).toMatchObject({ visionMode: 'claude', scanReady: false });
  });
});
