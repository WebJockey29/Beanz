import { ApiError, createApiClient, type ScanResponse } from '@beanz/shared';
import { API_BASE_URL, authHeaders } from '../lib/access';

/**
 * `/api/scan` upload through the typed client, with real upload progress and cancel.
 * The client takes an injectable `fetch`; this one is backed by XMLHttpRequest because
 * fetch has no upload-progress events. Loaded lazily (it pulls in zod via @beanz/shared).
 */

export type UploadPhase = 'uploading' | 'reading';

export interface ScanUploadOptions {
  /** Upload progress 0..1 while sending; `reading` once the bytes are sent and the server is working. */
  onProgress?: (phase: UploadPhase, fraction: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Tests inject a fake XHR constructor. */
  Xhr?: typeof XMLHttpRequest;
}

export function xhrFetch(opts: ScanUploadOptions = {}): typeof fetch {
  const Xhr = opts.Xhr ?? XMLHttpRequest;
  return (input, init = {}) =>
    new Promise<Response>((resolve, reject) => {
      const xhr = new Xhr();
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      xhr.open(init.method ?? 'GET', url);
      const headers = (init.headers ?? {}) as Record<string, string>;
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.timeout = opts.timeoutMs ?? 90_000;
      let finished = false;
      const onAbort = () => xhr.abort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const done = () => {
        finished = true;
        opts.signal?.removeEventListener('abort', onAbort);
      };

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) opts.onProgress?.('uploading', Math.min(1, e.loaded / e.total));
      };
      xhr.upload.onload = () => opts.onProgress?.('reading', 1);
      xhr.onload = () => {
        done();
        const status = xhr.status;
        const body = status === 204 || status === 205 || status === 304 ? null : xhr.responseText;
        const ct = xhr.getResponseHeader('content-type');
        resolve(new Response(body, { status: status < 200 ? 502 : status, headers: ct ? { 'content-type': ct } : {} }));
      };
      xhr.onerror = () => {
        done();
        reject(new TypeError('Network error'));
      };
      xhr.ontimeout = () => {
        done();
        reject(new TimeoutError());
      };
      xhr.onabort = () => {
        if (finished) return;
        done();
        reject(new DOMException('The upload was cancelled', 'AbortError'));
      };
      if (opts.signal?.aborted) {
        xhr.abort();
        return;
      }
      xhr.send(init.body as XMLHttpRequestBodyInit | null | undefined);
    });
}

class TimeoutError extends Error {
  constructor() {
    super('The scan took too long');
    this.name = 'TimeoutError';
  }
}

/** Scan a prepared photo. Throws ApiError; a timeout is `ApiError(0, 'timeout')`, a cancel `ApiError(0, 'cancelled')`. */
export async function uploadScan(image: Blob, filename: string, opts: ScanUploadOptions = {}): Promise<ScanResponse> {
  let timedOut = false;
  const base = xhrFetch(opts);
  const client = createApiClient({
    baseUrl: API_BASE_URL,
    headers: authHeaders,
    fetch: (input, init) =>
      base(input, init).catch((e: unknown) => {
        if (e instanceof TimeoutError) timedOut = true;
        throw e;
      }),
  });
  try {
    return await client.scan(image, filename);
  } catch (e) {
    if (opts.signal?.aborted) throw new ApiError(0, 'cancelled', 'The upload was cancelled');
    if (timedOut) throw new ApiError(0, 'timeout', 'The scan took too long');
    throw e;
  }
}

/** Plain scan without progress (background queue). */
export const scanBlob = (image: Blob, filename = 'label.jpg') => uploadScan(image, filename);
