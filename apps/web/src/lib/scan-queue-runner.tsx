import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { drainScanQueue, listQueuedScans, SCAN_QUEUE_EVENT } from '../data/scan-queue';
import { createBackoff, scanRetryAction } from './backoff';
import { scanErrorKind } from './scan-result';
import { useSync } from './sync';
import { useToast } from './toast';

/**
 * Scans photos saved offline as soon as the device is back online, then says so with a toast
 * that opens the review. Mounted once in the app shell. The upload code (and zod) only loads
 * when there is something to scan.
 *
 * Triggers: app start, `online`, any queue change, and a timed retry with backoff (30 s → 5 min)
 * while the phone is online but the server can't be reached or answers with a retryable error
 * (502/504, gateway 503, upstream 429; capped, see `shouldGiveUpScanRetry`). The timer stops while offline or
 * while the server wants an access code (401).
 */
export function ScanQueueRunner() {
  const { online, phase } = useSync();
  const locked = phase === 'locked';
  const toast = useToast();
  const navigate = useNavigate();
  const running = useRef(false);
  const [backoff] = useState(() => createBackoff());
  const runRef = useRef<() => Promise<void>>(async () => {});

  const run = useCallback(async () => {
    if (running.current || !online || locked) return;
    running.current = true;
    try {
      const pending = (await listQueuedScans()).filter((e) => e.status === 'pending');
      if (!pending.length) {
        backoff.reset();
        return;
      }
      const { scanBlob } = await import('../data/scan-upload');
      const res = await drainScanQueue(scanBlob, scanErrorKind);
      const next = scanRetryAction(res.stoppedBy, { online: typeof navigator === 'undefined' || navigator.onLine !== false, locked });
      if (next === 'retry') backoff.schedule(() => void runRef.current());
      else if (next === 'reset') backoff.reset();
      else backoff.cancel();
      const first = res.ready[0] ?? res.failed[0];
      if (!first) return;
      const n = res.ready.length;
      toast.show({
        message: n
          ? n === 1
            ? 'Your saved bag photo has been read.'
            : `${n} saved bag photos have been read.`
          : "Beanz couldn't read your saved bag photo.",
        actionLabel: n ? 'Check details' : 'See why',
        onAction: () => navigate(`/beans/scan?queued=${encodeURIComponent(first.id)}`),
      });
    } catch {
      // IndexedDB unavailable or the chunk failed to load: try again on the next trigger.
    } finally {
      running.current = false;
    }
  }, [online, locked, toast, navigate, backoff]);
  runRef.current = run;

  // Offline or locked: no timed retries (the `online` event / a saved code trigger the next run).
  useEffect(() => {
    if (!online || locked) backoff.cancel();
  }, [online, locked, backoff]);
  useEffect(() => () => backoff.cancel(), [backoff]);

  useEffect(() => {
    void run();
    const onChange = () => void run();
    window.addEventListener(SCAN_QUEUE_EVENT, onChange);
    return () => window.removeEventListener(SCAN_QUEUE_EVENT, onChange);
  }, [run]);

  return null;
}
