import 'fake-indexeddb/auto';
import { ApiError, type ScanResponse } from '@beanz/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fitWithin, prepareScanImage, SCAN_TARGET_BYTES, type Decoded } from '../src/lib/image';
import { scanErrorKind, scanErrorView, SCAN_ERROR_KINDS, toScanReview } from '../src/lib/scan-result';
import { drainScanQueue, enqueueScan, listQueuedScans, queuedBlob, removeQueuedScan, setScanQueueDbName } from '../src/data/scan-queue';
import { xhrFetch } from '../src/data/scan-upload';

/* ───────────── Image prep ───────────── */

function fakeDecoded(width: number, height: number, sizeFor: (w: number, q: number) => number) {
  const calls: Array<{ w: number; h: number; q: number }> = [];
  const close = vi.fn();
  const d: Decoded = {
    width,
    height,
    encode: async (w, h, q) => {
      calls.push({ w, h, q });
      return new Blob([new Uint8Array(sizeFor(w, q))], { type: 'image/jpeg' });
    },
    close,
  };
  return { d, calls, close };
}

describe('image prep', () => {
  it('fitWithin keeps the aspect ratio, caps the long edge and never upscales', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('downscales to 1600 px and encodes JPEG at 0.85 when that fits the target', async () => {
    const { d, calls, close } = fakeDecoded(4032, 3024, () => 400_000);
    const out = await prepareScanImage(new File([new Uint8Array(10)], 'IMG_1.HEIC'), { decode: async () => d });
    expect(calls).toEqual([{ w: 1600, h: 1200, q: 0.85 }]);
    expect(out).toMatchObject({ processed: true, filename: 'label.jpg', width: 1600, height: 1200 });
    expect(out.blob.type).toBe('image/jpeg');
    expect(close).toHaveBeenCalled();
  });

  it('steps quality, then size, down until the photo is under 1.5 MB', async () => {
    const { d, calls } = fakeDecoded(4000, 3000, (w, q) => (w === 1600 ? 2_500_000 : q < 0.8 ? 900_000 : 2_000_000));
    const out = await prepareScanImage(new Blob([new Uint8Array(10)]), { decode: async () => d });
    expect(calls.map((c) => [c.w, c.q])).toEqual([
      [1600, 0.85],
      [1600, 0.72],
      [1280, 0.72],
    ]);
    expect(out.blob.size).toBeLessThanOrEqual(SCAN_TARGET_BYTES);
  });

  it('uploads the original when the browser cannot decode it (e.g. HEIC on Chrome)', async () => {
    const heic = new File([new Uint8Array([0, 0, 0, 24])], 'IMG_2.HEIC', { type: 'image/heic' });
    const out = await prepareScanImage(heic, { decode: async () => null });
    expect(out).toMatchObject({ processed: false, filename: 'IMG_2.HEIC', width: null });
    expect(out.blob).toBe(heic);
    const thrown = await prepareScanImage(heic, { decode: () => Promise.reject(new Error('nope')) });
    expect(thrown.blob).toBe(heic);
  });

  it('falls back to the original when encoding fails', async () => {
    const close = vi.fn();
    const d: Decoded = { width: 10, height: 10, encode: () => Promise.reject(new Error('canvas')), close };
    const file = new Blob(['x']);
    const out = await prepareScanImage(file, { decode: async () => d });
    expect(out.blob).toBe(file);
    expect(close).toHaveBeenCalled();
  });
});

/* ───────────── Error mapping ───────────── */

describe('scan error mapping', () => {
  const kind = (status: number, code = 'x') => scanErrorKind(new ApiError(status, code, 'm'));
  it('maps every contract status to its designed state', () => {
    expect(kind(0, 'network_error')).toBe('offline');
    expect(kind(0, 'timeout')).toBe('upstream');
    expect(kind(400, 'bad_request')).toBe('bad_photo');
    expect(kind(401, 'unauthorized')).toBe('locked');
    expect(kind(413, 'payload_too_large')).toBe('too_large');
    expect(kind(415, 'unsupported_media_type')).toBe('unsupported');
    expect(kind(422, 'not_a_coffee_bag')).toBe('not_coffee');
    expect(kind(422, 'label_unreadable')).toBe('unreadable');
    expect(kind(429, 'scan_limit_reached')).toBe('rate_limited');
    expect(kind(500, 'internal')).toBe('upstream');
    expect(kind(501, 'not_implemented')).toBe('not_set_up');
    expect(kind(502, 'upstream_error')).toBe('upstream');
    expect(kind(503, 'scan_not_configured')).toBe('not_set_up');
    expect(scanErrorKind(new Error('boom'))).toBe('upstream');
  });

  it('gives each state a next step: retake for photo problems, manual for 503, save-later offline', () => {
    expect(scanErrorView('not_coffee').primary).toBe('retake');
    expect(scanErrorView('unsupported').primary).toBe('retake');
    expect(scanErrorView('not_set_up').primary).toBe('manual');
    expect(scanErrorView('offline').primary).toBe('queue');
    expect(scanErrorView('rate_limited').primary).toBe('manual');
    expect(scanErrorView('upstream').primary).toBe('retry');
    for (const k of SCAN_ERROR_KINDS) expect(scanErrorView(k).title.length).toBeGreaterThan(0);
  });
});

/* ───────────── Review mapping ───────────── */

const base: ScanResponse = {
  mode: 'claude',
  profile: {
    roaster: 'Northside',
    name: 'Guji',
    origin: 'Ethiopia',
    region: null,
    altitudeM: 2100,
    variety: 'Heirloom',
    process: 'natural',
    roastLevel: 'light',
    roastDate: null,
    tastingNotes: [],
  },
  confidence: { roaster: 0.95, name: 0.9, origin: 0.99, altitudeM: 0.5, variety: 0.69, roastLevel: 0.8 },
  warnings: [],
};

describe('scan review mapping', () => {
  it('without checkThis, flags fields that have a value and confidence < CHECK_THRESHOLD (0.6)', () => {
    expect(toScanReview(base).flagged).toEqual(['altitudeM']);
    const noValue = { ...base, confidence: { ...base.confidence, region: 0.1 } };
    expect(toScanReview(noValue).flagged).toEqual(['altitudeM']);
  });

  it("uses the server's checkThis list and evidence (extras keys ignored by the form)", () => {
    const r = toScanReview({ ...base, checkThis: ['variety', 'species'], evidence: { variety: 'Ethiopian landraces', species: '100% Arabica', name: null } } as unknown as ScanResponse);
    expect(r.flagged).toEqual(['variety']);
    expect(r.evidence).toEqual({ variety: 'Ethiopian landraces' });
  });

  it("uses the server's threshold and explicit flag list, and reads evidence", () => {
    const withThreshold = { ...base, lowConfidenceThreshold: 0.85 } as ScanResponse;
    expect(toScanReview(withThreshold).flagged).toEqual(['altitudeM', 'variety', 'roastLevel']);
    const explicit = { ...base, flagged: ['roastLevel', 'bogus'], evidence: { roastLevel: { text: ' "City roast" ' }, variety: 'Heirloom', bogus: 'x' } } as unknown as ScanResponse;
    const r = toScanReview(explicit);
    expect(r.flagged).toEqual(['roastLevel']);
    expect(r.evidence).toEqual({ roastLevel: '"City roast"', variety: 'Heirloom' });
  });

  it('treats an empty or near-empty profile as unreadable', () => {
    const empty = { ...base, profile: { ...base.profile, roaster: null, name: null, origin: null, altitudeM: null, variety: null, process: null, roastLevel: null } };
    expect(toScanReview(empty).unreadable).toBe(true);
    expect(toScanReview({ ...empty, profile: { ...empty.profile, origin: 'Kenya' } }).unreadable).toBe(true);
    expect(toScanReview(base).unreadable).toBe(false);
  });
});

/* ───────────── Offline queue ───────────── */

describe('offline scan queue', () => {
  beforeEach(() => setScanQueueDbName(`scan-queue-${Math.random()}`));

  it('stores the compressed photo and gives it back byte-for-byte', async () => {
    const e = await enqueueScan(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
    const [stored] = await listQueuedScans();
    expect(stored).toMatchObject({ id: e.id, status: 'pending', type: 'image/jpeg', filename: 'label.jpg' });
    const blob = queuedBlob(stored!);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await removeQueuedScan(e.id);
    expect(await listQueuedScans()).toEqual([]);
  });

  it('drains in order: ready on success, failed with a kind on a real error, stops when offline', async () => {
    const a = await enqueueScan(new Blob(['a']));
    const b = await enqueueScan(new Blob(['b']));
    const c = await enqueueScan(new Blob(['c']));
    const scan = vi
      .fn()
      .mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new ApiError(422, 'not_coffee_bag', 'no'))
      .mockRejectedValueOnce(new ApiError(0, 'network_error', 'offline'));
    const res = await drainScanQueue(scan, scanErrorKind);
    expect(res.ready.map((e) => e.id)).toEqual([a.id]);
    expect(res.failed.map((e) => [e.id, e.errorKind])).toEqual([[b.id, 'not_coffee']]);
    expect(res.stillOffline).toBe(true);
    const after = await listQueuedScans();
    expect(after.map((e) => e.status)).toEqual(['ready', 'failed', 'pending']);
    expect(after[0]!.result?.profile.name).toBe('Guji');
    expect(after[2]!.id).toBe(c.id);

    // Back online: only the pending one is sent again.
    const again = vi.fn().mockResolvedValue(base);
    const res2 = await drainScanQueue(again, scanErrorKind);
    expect(again).toHaveBeenCalledTimes(1);
    expect(res2.ready.map((e) => e.id)).toEqual([c.id]);
  });
});

/* ───────────── XHR upload ───────────── */

class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress?: (e: ProgressEvent) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  ontimeout?: () => void;
  timeout = 0;
  status = 0;
  responseText = '';
  headers: Record<string, string> = {};
  method = '';
  url = '';
  constructor() {
    FakeXhr.last = this;
  }
  open(m: string, u: string) {
    this.method = m;
    this.url = u;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  getResponseHeader() {
    return 'application/json';
  }
  send() {}
  abort() {
    this.onabort?.();
  }
}

describe('xhrFetch', () => {
  it('reports upload progress, then the reading phase, and resolves a Response', async () => {
    const onProgress = vi.fn();
    const f = xhrFetch({ onProgress, Xhr: FakeXhr as unknown as typeof XMLHttpRequest });
    const p = f('/api/scan', { method: 'POST', headers: { authorization: 'Bearer t' }, body: new FormData() });
    const x = FakeXhr.last;
    expect(x.headers.authorization).toBe('Bearer t');
    x.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 } as ProgressEvent);
    x.upload.onload?.();
    x.status = 422;
    x.responseText = '{"error":{"code":"not_coffee_bag","message":"no"}}';
    x.onload?.();
    const res = await p;
    expect(onProgress.mock.calls).toEqual([
      ['uploading', 0.5],
      ['reading', 1],
    ]);
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('not_coffee_bag');
  });

  it('cancels through the AbortSignal', async () => {
    const ctrl = new AbortController();
    const p = xhrFetch({ signal: ctrl.signal, Xhr: FakeXhr as unknown as typeof XMLHttpRequest })('/api/scan', { method: 'POST' });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
