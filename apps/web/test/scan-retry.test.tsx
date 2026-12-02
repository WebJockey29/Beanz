import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError, type ScanResponse } from '@beanz/shared';
import { createBackoff, scanRetryAction, SCAN_RETRY_MAX_MS, SCAN_RETRY_MIN_MS } from '../src/lib/backoff';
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
