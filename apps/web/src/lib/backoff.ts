/**
 * A single pending retry with exponential backoff (used by the scan-later queue when the phone
 * is online but the server can't be reached). Pure and timer-injectable, so it is unit-tested.
 *
 * `schedule(fn)` waits the current delay, then calls `fn`; each schedule doubles the next delay
 * up to `maxMs`. `reset()` cancels and goes back to `minMs` (after a success, or when there is
 * nothing left to retry). `cancel()` stops the pending retry but keeps the current delay (offline,
 * locked: the next real trigger tries at once and, if it fails again, continues the backoff).
 */
export const SCAN_RETRY_MIN_MS = 30_000;
export const SCAN_RETRY_MAX_MS = 5 * 60_000;
/**
 * A queued photo the server keeps refusing with a retryable error (502 `upstream_error`, other 5xx,
 * upstream 429) is marked failed after this many attempts in a row, or once this long has passed
 * since its first such failure, whichever comes first. 6 attempts ≈ 0 s, 30 s, 1, 2, 4, 5 min.
 */
export const SCAN_RETRY_MAX_ATTEMPTS = 6;
export const SCAN_RETRY_MAX_TOTAL_MS = 30 * 60_000;

export type Backoff = {
  schedule: (fn: () => void) => number;
  cancel: () => void;
  reset: () => void;
  readonly pending: boolean;
  /** The delay the next `schedule` will use. */
  readonly nextDelay: number;
};

type Timers = {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

export function createBackoff({ minMs = SCAN_RETRY_MIN_MS, maxMs = SCAN_RETRY_MAX_MS, factor = 2, setTimer, clearTimer }: { minMs?: number; maxMs?: number; factor?: number } & Timers = {}): Backoff {
  const set = setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clear = clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let delay = minMs;
  let handle: unknown = null;

  const cancel = () => {
    if (handle != null) clear(handle);
    handle = null;
  };

  return {
    schedule(fn) {
      cancel();
      const ms = delay;
      delay = Math.min(delay * factor, maxMs);
      handle = set(() => {
        handle = null;
        fn();
      }, ms);
      return ms;
    },
    cancel,
    reset() {
      cancel();
      delay = minMs;
    },
    get pending() {
      return handle != null;
    },
    get nextDelay() {
      return delay;
    },
  };
}

/**
 * After a drain of the scan queue: retry on a timer when the phone says it is online but the
 * server didn't answer (a network-level failure) or answered with a retryable server error
 * (`upstream`: 502, 504, a gateway 503, upstream 429). Offline waits for the `online` event, a 401
 * for the access code, a daily limit for tomorrow.
 */
export function scanRetryAction(stoppedBy: string | undefined, ctx: { online: boolean; locked: boolean }): 'retry' | 'wait' | 'reset' {
  if (!stoppedBy) return 'reset';
  if ((stoppedBy === 'offline' || stoppedBy === 'upstream') && ctx.online && !ctx.locked) return 'retry';
  return 'wait';
}

/** A retryable server error on a queued photo: keep it pending, or give up after the cap. */
export function shouldGiveUpScanRetry(attempts: number, firstFailedAt: number, now: number): boolean {
  return attempts >= SCAN_RETRY_MAX_ATTEMPTS || now - firstFailedAt >= SCAN_RETRY_MAX_TOTAL_MS;
}
