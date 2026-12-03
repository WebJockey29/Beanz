import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ScanResponse } from '@beanz/shared';
import type { ScanErrorKind } from '../lib/scan-result';
import { shouldGiveUpScanRetry } from '../lib/backoff';

/**
 * "Save photo and scan later": compressed label photos taken offline wait here (own small
 * IndexedDB database, separate from the sync store) and are scanned when the device is back
 * online. Bytes are stored as an ArrayBuffer (Blob-in-IndexedDB is unreliable on older iOS).
 */
export type QueuedScanStatus = 'pending' | 'ready' | 'failed';

export interface QueuedScan {
  id: string;
  createdAt: number;
  bytes: ArrayBuffer;
  type: string;
  filename: string;
  status: QueuedScanStatus;
  result?: ScanResponse;
  errorKind?: ScanErrorKind;
  /** Retryable server errors (`upstream`) in a row, and when the first of them happened. */
  retryAttempts?: number;
  firstRetryAt?: number;
}

interface QueueSchema extends DBSchema {
  scans: { key: string; value: QueuedScan };
}

export const SCAN_QUEUE_DB = 'beanz-scan-queue';
/** Window event fired whenever the queue changes (same tab). */
export const SCAN_QUEUE_EVENT = 'beanz:scan-queue';

let dbp: Promise<IDBPDatabase<QueueSchema>> | null = null;
let dbName = SCAN_QUEUE_DB;

/** Tests: use a fresh database name. */
export function setScanQueueDbName(name: string) {
  dbName = name;
  dbp = null;
}

function db() {
  dbp ??= openDB<QueueSchema>(dbName, 1, {
    upgrade(d) {
      d.createObjectStore('scans', { keyPath: 'id' });
    },
  });
  return dbp;
}

function changed() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SCAN_QUEUE_EVENT));
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);

async function toBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Response(blob).arrayBuffer();
}

/** Strictly increasing, so photos taken in the same millisecond keep their order. */
let lastAt = 0;

export async function enqueueScan(blob: Blob, filename = 'label.jpg'): Promise<QueuedScan> {
  lastAt = Math.max(Date.now(), lastAt + 1);
  const entry: QueuedScan = { id: newId(), createdAt: lastAt, bytes: await toBytes(blob), type: blob.type || 'image/jpeg', filename, status: 'pending' };
  await (await db()).put('scans', entry);
  changed();
  return entry;
}

export async function listQueuedScans(): Promise<QueuedScan[]> {
  const all = await (await db()).getAll('scans');
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getQueuedScan(id: string): Promise<QueuedScan | undefined> {
  return (await db()).get('scans', id);
}

export async function updateQueuedScan(id: string, patch: Partial<Omit<QueuedScan, 'id'>>): Promise<void> {
  const d = await db();
  const cur = await d.get('scans', id);
  if (!cur) return;
  await d.put('scans', { ...cur, ...patch });
  changed();
}

export async function removeQueuedScan(id: string): Promise<void> {
  await (await db()).delete('scans', id);
  changed();
}

export const queuedBlob = (e: QueuedScan) => new Blob([e.bytes], { type: e.type });

export interface DrainResult {
  ready: QueuedScan[];
  failed: QueuedScan[];
  /** Stopped early because the connection dropped again. */
  stillOffline: boolean;
  /** Why the drain stopped early with photos still pending (offline / locked / rate_limited / upstream). */
  stoppedBy?: ScanErrorKind;
}

/**
 * Scan every pending photo in order. A network failure stops the drain (still offline) and
 * leaves the rest pending; so does a retryable server error (`upstream`: 502/504, gateway 503,
 * upstream 429) until that photo hits the retry cap (`shouldGiveUpScanRetry`), when it is marked
 * failed. Any other error (413/415/422/400, …) marks that photo failed at once with its kind.
 */
export async function drainScanQueue(
  scan: (blob: Blob, filename: string) => Promise<ScanResponse>,
  kindOf: (err: unknown) => ScanErrorKind,
): Promise<DrainResult> {
  const out: DrainResult = { ready: [], failed: [], stillOffline: false };
  for (const e of await listQueuedScans()) {
    if (e.status !== 'pending') continue;
    try {
      const result = await scan(queuedBlob(e), e.filename);
      await updateQueuedScan(e.id, { status: 'ready', result });
      out.ready.push({ ...e, status: 'ready', result });
    } catch (err) {
      const kind = kindOf(err);
      if (kind === 'offline' || kind === 'locked' || kind === 'rate_limited') {
        // Try again later (back online / code entered / after a pause); keep it pending.
        out.stillOffline = kind === 'offline';
        out.stoppedBy = kind;
        break;
      }
      if (kind === 'upstream') {
        const now = Date.now();
        const retryAttempts = (e.retryAttempts ?? 0) + 1;
        const firstRetryAt = e.firstRetryAt ?? now;
        if (!shouldGiveUpScanRetry(retryAttempts, firstRetryAt, now)) {
          await updateQueuedScan(e.id, { retryAttempts, firstRetryAt });
          out.stoppedBy = kind;
          break;
        }
      }
      await updateQueuedScan(e.id, { status: 'failed', errorKind: kind });
      out.failed.push({ ...e, status: 'failed', errorKind: kind });
    }
  }
  return out;
}
