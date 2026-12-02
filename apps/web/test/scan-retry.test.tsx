import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError, type ScanResponse } from '@beanz/shared';
import { createBackoff, scanRetryAction, shouldGiveUpScanRetry, SCAN_RETRY_MAX_ATTEMPTS, SCAN_RETRY_MAX_MS, SCAN_RETRY_MAX_TOTAL_MS, SCAN_RETRY_MIN_MS } from '../src/lib/backoff';
import { drainScanQueue, enqueueScan, listQueuedScans, setScanQueueDbName } from '../src/data/scan-queue';
import { scanErrorKind } from '../src/lib/scan-result';
import { ScanQueueRunner } from '../src/lib/scan-queue-runner';
import { ToastProvider } from '../src/lib/toast';
import { SyncProvider } from '../src/lib/sync';

const scanBlob = vi.fn();
vi.mock('../src/data/scan-upload', () => ({ scanBlob: (...a: unknown[]) => scanBlob(...a) }));

const ok = { profile: { name: 'Guji', roaster: null, origin: null, region: null, altitudeM: null, variety: null, process: null, roastLevel: null, roastDate: null, tastingNotes: [] }, confidence: {}, warnings: [] } as unknown as ScanResponse;

describe('backoff', () => {
  it('doubles from 30 s up to a 5 min cap; reset goes back to 30 s', () => {
    const timers: Array<[() => void, number]> = [];
    const b = createBackoff({ setTimer: (fn, ms) => timers.push([fn, ms]), clearTimer: () => {} });
    const delays = Array.from({ length: 6 }, () => b.schedule(() => {}));
    expect(delays).toEqual([30_000, 60_000, 120_000, 240_000, SCAN_RETRY_MAX_MS, SCAN_RETRY_MAX_MS]);
    b.reset();
    expect(b.nextDelay).toBe(SCAN_RETRY_MIN_MS);
    expect(b.pending).toBe(false);
  });

  it('runs once per schedule; cancel stops the pending retry', () => {
    vi.useFakeTimers();
    try {
      const b = createBackoff();
      const fn = vi.fn();
      b.schedule(fn);
      expect(b.pending).toBe(true);
      vi.advanceTimersByTime(29_999);
      expect(fn).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(b.pending).toBe(false);
      b.schedule(fn);
      b.cancel();
      vi.advanceTimersByTime(SCAN_RETRY_MAX_MS);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(b.nextDelay).toBe(120_000); // cancel keeps the backoff level
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries only when online, unlocked and the server was unreachable', () => {
    expect(scanRetryAction('offline', { online: true, locked: false })).toBe('retry');
    expect(scanRetryAction('offline', { online: false, locked: false })).toBe('wait');
    expect(scanRetryAction('offline', { online: true, locked: true })).toBe('wait');
    expect(scanRetryAction('locked', { online: true, locked: false })).toBe('wait');
    expect(scanRetryAction('rate_limited', { online: true, locked: false })).toBe('wait');
    expect(scanRetryAction(undefined, { online: true, locked: false })).toBe('reset');
    expect(scanRetryAction('upstream', { online: true, locked: false })).toBe('retry');
    expect(scanRetryAction('upstream', { online: false, locked: false })).toBe('wait');
    expect(scanRetryAction('upstream', { online: true, locked: true })).toBe('wait');
  });

  it('gives up on retryable server errors after the attempt or time cap', () => {
    expect(shouldGiveUpScanRetry(1, 0, 0)).toBe(false);
    expect(shouldGiveUpScanRetry(SCAN_RETRY_MAX_ATTEMPTS - 1, 0, 60_000)).toBe(false);
    expect(shouldGiveUpScanRetry(SCAN_RETRY_MAX_ATTEMPTS, 0, 60_000)).toBe(true);
    expect(shouldGiveUpScanRetry(2, 0, SCAN_RETRY_MAX_TOTAL_MS)).toBe(true);
  });

  it('maps retryable server errors to upstream, permanent ones stay as they were', () => {
    expect(scanErrorKind(new ApiError(502, 'upstream_error', 'x'))).toBe('upstream');
    expect(scanErrorKind(new ApiError(504, 'gateway_timeout', 'x'))).toBe('upstream');
    expect(scanErrorKind(new ApiError(503, 'unavailable', 'x'))).toBe('upstream');
    expect(scanErrorKind(new ApiError(429, 'overloaded', 'x'))).toBe('upstream');
    expect(scanErrorKind(new ApiError(429, 'scan_limit_reached', 'x'))).toBe('rate_limited');
    expect(scanErrorKind(new ApiError(503, 'scan_not_configured', 'x'))).toBe('not_set_up');
  });

  it('drainScanQueue keeps a photo pending on 502 until the cap, but fails 413/415/422 at once', async () => {
    setScanQueueDbName(`scan-retry-upstream-${Math.random()}`);
    const e = await enqueueScan(new Blob(['a']));
    const bad = vi.fn().mockRejectedValue(new ApiError(502, 'upstream_error', 'busy'));
    for (let i = 1; i < SCAN_RETRY_MAX_ATTEMPTS; i++) {
      const r = await drainScanQueue(bad, scanErrorKind);
      expect(r.stoppedBy).toBe('upstream');
      expect(r.failed).toEqual([]);
      expect((await listQueuedScans())[0]).toMatchObject({ status: 'pending', retryAttempts: i });
    }
    const last = await drainScanQueue(bad, scanErrorKind);
    expect(last.stoppedBy).toBeUndefined();
    expect(last.failed.map((f) => [f.id, f.errorKind])).toEqual([[e.id, 'upstream']]);

    for (const [status, code] of [[413, 'payload_too_large'], [415, 'unsupported_media_type'], [422, 'not_coffee_bag']] as const) {
      setScanQueueDbName(`scan-retry-perm-${status}-${Math.random()}`);
      await enqueueScan(new Blob(['b']));
      const r = await drainScanQueue(vi.fn().mockRejectedValue(new ApiError(status, code, 'no')), scanErrorKind);
      expect(r.stoppedBy).toBeUndefined();
      expect(r.failed).toHaveLength(1);
    }

    setScanQueueDbName(`scan-retry-limit-${Math.random()}`);
    await enqueueScan(new Blob(['c']));
    const lim = await drainScanQueue(vi.fn().mockRejectedValue(new ApiError(429, 'scan_limit_reached', 'tomorrow')), scanErrorKind);
    expect(lim.stoppedBy).toBe('rate_limited');
    expect((await listQueuedScans())[0]!.status).toBe('pending');
  });

  it('drainScanQueue reports why it stopped', async () => {
    setScanQueueDbName(`scan-retry-drain-${Math.random()}`);
    await enqueueScan(new Blob(['a']));
    const down = await drainScanQueue(vi.fn().mockRejectedValue(new ApiError(0, 'network_error', 'down')), scanErrorKind);
    expect(down.stoppedBy).toBe('offline');
    const locked = await drainScanQueue(vi.fn().mockRejectedValue(new ApiError(401, 'unauthorized', 'code')), scanErrorKind);
    expect(locked.stoppedBy).toBe('locked');
    const done = await drainScanQueue(vi.fn().mockResolvedValue(ok), scanErrorKind);
    expect(done.stoppedBy).toBeUndefined();
  });
});

describe('ScanQueueRunner timed retry', () => {
  beforeEach(() => {
    setScanQueueDbName(`scan-retry-runner-${Math.random()}`);
    scanBlob.mockReset();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  });

  const mount = () =>
    render(
      <MemoryRouter>
        <SyncProvider>
          <ToastProvider>
            <ScanQueueRunner />
          </ToastProvider>
        </SyncProvider>
      </MemoryRouter>,
    );
  const flush = async (ms = 0) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('server down while online: retries after 30 s, then 60 s, and reads the photo once it answers', async () => {
    await enqueueScan(new Blob(['a']));
    scanBlob.mockRejectedValueOnce(new ApiError(0, 'network_error', 'down')).mockRejectedValueOnce(new ApiError(0, 'network_error', 'down')).mockResolvedValue(ok);
    mount();
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(1));
    await flush(29_000);
    expect(scanBlob).toHaveBeenCalledTimes(1);
    await flush(1_500);
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(2));
    await flush(59_000);
    expect(scanBlob).toHaveBeenCalledTimes(2);
    await flush(1_500);
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(3));
    await vi.waitFor(async () => expect((await listQueuedScans())[0]!.status).toBe('ready'));
    await flush(10 * 60_000);
    expect(scanBlob).toHaveBeenCalledTimes(3); // nothing pending: no more retries
  });

  it('502 upstream_error: stays pending, retries after 30 s, and reads the photo once the server recovers', async () => {
    await enqueueScan(new Blob(['a']));
    scanBlob.mockRejectedValueOnce(new ApiError(502, 'upstream_error', 'busy')).mockResolvedValue(ok);
    mount();
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(1));
    expect((await listQueuedScans())[0]!.status).toBe('pending');
    await flush(31_000);
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () => expect((await listQueuedScans())[0]!.status).toBe('ready'));
  });

  it('502 that never recovers: marked failed after the attempt cap, then no more retries', async () => {
    await enqueueScan(new Blob(['a']));
    scanBlob.mockRejectedValue(new ApiError(502, 'upstream_error', 'busy'));
    mount();
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(1));
    for (let i = 0; i < SCAN_RETRY_MAX_ATTEMPTS; i++) await flush(SCAN_RETRY_MAX_MS + 1_000);
    await vi.waitFor(async () => expect((await listQueuedScans())[0]!.status).toBe('failed'));
    expect(scanBlob).toHaveBeenCalledTimes(SCAN_RETRY_MAX_ATTEMPTS);
    await flush(SCAN_RETRY_MAX_MS * 3);
    expect(scanBlob).toHaveBeenCalledTimes(SCAN_RETRY_MAX_ATTEMPTS);
  });

  it('going offline stops the timer', async () => {
    await enqueueScan(new Blob(['a']));
    scanBlob.mockRejectedValue(new ApiError(0, 'network_error', 'down'));
    mount();
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(1));
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    await flush(SCAN_RETRY_MAX_MS * 2);
    expect(scanBlob).toHaveBeenCalledTimes(1);
  });

  it('a 401 does not retry on a timer', async () => {
    await enqueueScan(new Blob(['a']));
    scanBlob.mockRejectedValue(new ApiError(401, 'unauthorized', 'code'));
    mount();
    await vi.waitFor(() => expect(scanBlob).toHaveBeenCalledTimes(1));
    await flush(SCAN_RETRY_MAX_MS * 2);
    expect(scanBlob).toHaveBeenCalledTimes(1);
    expect((await listQueuedScans())[0]!.status).toBe('pending');
  });
});
