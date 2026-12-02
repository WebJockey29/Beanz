import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { drainScanQueue, listQueuedScans, SCAN_QUEUE_EVENT } from '../data/scan-queue';
import { scanErrorKind } from './scan-result';
import { useSync } from './sync';
import { useToast } from './toast';

/**
 * Scans photos saved offline as soon as the device is back online, then says so with a toast
 * that opens the review. Mounted once in the app shell. The upload code (and zod) only loads
 * when there is something to scan.
 */
export function ScanQueueRunner() {
  const { online } = useSync();
  const toast = useToast();
  const navigate = useNavigate();
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current || !online) return;
    running.current = true;
    try {
      const pending = (await listQueuedScans()).filter((e) => e.status === 'pending');
      if (!pending.length) return;
      const { scanBlob } = await import('../data/scan-upload');
      const res = await drainScanQueue(scanBlob, scanErrorKind);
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
  }, [online, toast, navigate]);

  useEffect(() => {
    void run();
    const onChange = () => void run();
    window.addEventListener(SCAN_QUEUE_EVENT, onChange);
    return () => window.removeEventListener(SCAN_QUEUE_EVENT, onChange);
  }, [run]);

  return null;
}
