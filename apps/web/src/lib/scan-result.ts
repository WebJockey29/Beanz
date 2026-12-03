/**
 * Pure mapping for the scan flow: an `/api/scan` failure → the designed error view, and a
 * `ScanResponse` → what the review form needs (draft, flagged fields, evidence).
 * No zod / API client imports here, so it stays cheap and unit-testable.
 */
import type { BeanDraft, ScanResponse } from '@beanz/shared';
import { CHECK_THRESHOLD } from '@beanz/model';

/* ───────────── Errors ───────────── */

export type ScanErrorKind =
  | 'offline'
  | 'too_large'
  | 'unsupported'
  | 'not_coffee'
  | 'unreadable'
  | 'rate_limited'
  | 'upstream'
  | 'not_set_up'
  | 'locked'
  | 'bad_photo';

export interface ScanErrorView {
  kind: ScanErrorKind;
  title: string;
  body: string;
  /** Main action. `retake` → back to capture; `retry` → resend the same photo; `queue` → save for later;
   *  `manual` → manual entry; `code` → open the access code sheet. */
  primary: 'retake' | 'retry' | 'queue' | 'manual' | 'code';
  /** Offer "Try again" with the same photo as a secondary action. */
  canRetry: boolean;
}

/** Anything shaped like the client's ApiError (status 0 = network failure). */
type ErrLike = { status?: unknown; code?: unknown; message?: unknown; details?: unknown };

const VIEWS: Record<ScanErrorKind, Omit<ScanErrorView, 'kind'>> = {
  offline: {
    title: "You're offline",
    body: 'The photo is ready, but there is no connection to read it. Save it and Beanz reads it when you are back online.',
    primary: 'queue',
    canRetry: true,
  },
  too_large: {
    title: 'This photo is too big to send',
    body: 'Take a new photo of just the label, or pick a smaller one from your photos.',
    primary: 'retake',
    canRetry: false,
  },
  unsupported: {
    title: "Beanz can't open this photo",
    body: 'The file is in a format the scanner can’t read (some HEIC photos). Take the photo with the camera button instead, or pick a JPEG or PNG.',
    primary: 'retake',
    canRetry: false,
  },
  not_coffee: {
    title: "That doesn't look like a coffee bag",
    body: 'Point the camera at the front label of the bag, with the coffee name and roaster in view.',
    primary: 'retake',
    canRetry: false,
  },
  unreadable: {
    title: "Couldn't read this label",
    body: 'The photo may be blurry, or the label curves away from the camera. Try again in brighter light, or enter the details by hand.',
    primary: 'retake',
    canRetry: false,
  },
  rate_limited: {
    title: "You've used today's scans",
    body: 'Enter the details by hand for this bag, or scan it again tomorrow.',
    primary: 'manual',
    canRetry: false,
  },
  upstream: {
    title: "The label reader didn't answer",
    body: 'This is on our side, not your photo. Try again in a moment, or enter the details by hand.',
    primary: 'retry',
    canRetry: false,
  },
  not_set_up: {
    title: "Scanning isn't set up yet",
    body: 'Enter the details by hand for now. It takes about a minute, and only the name is required.',
    primary: 'manual',
    canRetry: false,
  },
  locked: {
    title: 'Enter your access code to scan',
    body: 'This copy of Beanz needs the access code from its owner before it can read labels.',
    primary: 'code',
    canRetry: false,
  },
  bad_photo: {
    title: "Couldn't send this photo",
    body: 'Something about the file stopped the upload. Take a new photo, or enter the details by hand.',
    primary: 'retake',
    canRetry: false,
  },
};

export const scanErrorView = (kind: ScanErrorKind): ScanErrorView => ({ kind, ...VIEWS[kind] });

export const SCAN_ERROR_KINDS = Object.keys(VIEWS) as ScanErrorKind[];

const UNREADABLE_CODE = /unreadable|illegible|blurry|no_text|not_readable/i;
const NOT_A_BAG_CODE = /not_a_coffee_bag|not_coffee/i;

/** Map an `/api/scan` failure (ApiError or anything else thrown) to its error kind. */
export function scanErrorKind(err: unknown): ScanErrorKind {
  const e = (err ?? {}) as ErrLike;
  const status = typeof e.status === 'number' ? e.status : -1;
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'timeout') return 'upstream';
  switch (status) {
    case 0:
      return 'offline';
    case 401:
    case 403:
      return 'locked';
    case 413:
      return 'too_large';
    case 415:
      return 'unsupported';
    case 422:
      return UNREADABLE_CODE.test(code) && !NOT_A_BAG_CODE.test(code) ? 'unreadable' : 'not_coffee';
    case 429:
      // Only the daily scan limit waits for tomorrow; any other 429 is upstream overload (retryable).
      return code === 'scan_limit_reached' || code === '' ? 'rate_limited' : 'upstream';
    case 501:
      return 'not_set_up';
    case 503:
      // `scan_not_configured` (or no code: our own server) is permanent; a gateway/overload 503 is retryable.
      return code === 'scan_not_configured' || code === '' ? 'not_set_up' : 'upstream';
    case 400:
      return 'bad_photo';
    default:
      return 'upstream';
  }
}

/* ───────────── Review ───────────── */

/** Fallback when the server sends no `checkThis` list: same rule and threshold as the server. */
export const DEFAULT_LOW_CONFIDENCE = CHECK_THRESHOLD;

export type DraftField = keyof BeanDraft;
/** Fields the review form shows (flags/evidence for other extras are not displayed). */
export const DRAFT_FIELDS: DraftField[] = ['name', 'roaster', 'origin', 'region', 'altitudeM', 'variety', 'process', 'roastLevel', 'roastDate', 'tastingNotes', 'producer'];

export interface ScanReview {
  draft: BeanDraft;
  confidence: ScanResponse['confidence'];
  /** Fields to mark "Check this". */
  flagged: DraftField[];
  /** What the reader saw on the label, per field (shown as `Read: "…"`). */
  evidence: Partial<Record<DraftField, string>>;
  /** Nothing usable came back: show the unreadable prompt instead of an empty form. */
  unreadable: boolean;
  warnings: string[];
}

const isField = (k: unknown): k is DraftField => typeof k === 'string' && (DRAFT_FIELDS as string[]).includes(k);

/**
 * Flags come from the server's `checkThis` (fields with a value and confidence < CHECK_THRESHOLD)
 * and hints from `evidence` (field → quoted label text). Both are read defensively, so older
 * servers (confidence only) still get flags by the same rule on the client.
 */
export function toScanReview(res: ScanResponse): ScanReview {
  const extra = res as ScanResponse & Record<string, unknown>;
  const threshold =
    typeof extra.lowConfidenceThreshold === 'number' ? extra.lowConfidenceThreshold : typeof extra.threshold === 'number' ? extra.threshold : DEFAULT_LOW_CONFIDENCE;

  const listed = [extra.checkThis, extra.flagged, extra.needsReview].find(Array.isArray) as unknown[] | undefined;
  const p = res.profile;
  const hasValue = (k: DraftField) => {
    const v = p[k];
    return Array.isArray(v) ? v.length > 0 : v != null && v !== '';
  };
  const flagged = new Set<DraftField>();
  if (listed) {
    for (const k of listed) if (isField(k)) flagged.add(k);
  } else {
    for (const k of DRAFT_FIELDS) {
      const c = res.confidence?.[k];
      if (c != null && c < threshold && hasValue(k)) flagged.add(k);
    }
  }

  const evidence: Partial<Record<DraftField, string>> = {};
  if (extra.evidence && typeof extra.evidence === 'object') {
    for (const [k, v] of Object.entries(extra.evidence as Record<string, unknown>)) {
      const text = typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { text?: unknown }).text === 'string' ? (v as { text: string }).text : null;
      if (isField(k) && text && text.trim()) evidence[k] = text.trim().slice(0, 140);
    }
  }

  const filled = DRAFT_FIELDS.filter(hasValue);
  const unreadable = filled.length === 0 || (!p.name && !p.roaster && filled.length < 2);

  return { draft: p, confidence: res.confidence, flagged: DRAFT_FIELDS.filter((k) => flagged.has(k)), evidence, unreadable, warnings: res.warnings ?? [] };
}
