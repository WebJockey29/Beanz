import { z } from 'zod';
import { BeanFields, FieldConfidence } from './entities';

export const SCAN_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;
/** Default server-side upload cap (bytes); the server may be configured lower. */
export const SCAN_MAX_BYTES_DEFAULT = 8 * 1024 * 1024;
/**
 * Types the real vision model (VISION_MODE=claude) accepts. HEIC/HEIF can't be converted on the
 * server (Workers have no image codecs): the client must send JPEG (the web app re-encodes every
 * photo through a canvas). Mock mode still accepts HEIC/HEIF.
 */
export const SCAN_VISION_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/**
 * Largest image the vision model accepts (Claude: 5 MB base64 per image → 3.75 MiB of bytes).
 * The web app's 1600 px JPEG is ~0.2–0.8 MB.
 */
export const SCAN_VISION_MAX_BYTES = 3.75 * 1024 * 1024;

/** Extracted, *unsaved* bean profile. Every field may be missing; the user confirms before saving. */
export const BeanDraft = BeanFields.pick({
  roaster: true,
  origin: true,
  region: true,
  altitudeM: true,
  variety: true,
  process: true,
  roastLevel: true,
  roastDate: true,
  tastingNotes: true,
  producer: true,
  altitudeRangeM: true,
  species: true,
  robustaPct: true,
  roastDegree: true,
  roastDegreeScale: true,
  roastLevelBasis: true,
  bestBeforeDate: true,
  isBlend: true,
  intendedUse: true,
  netWeightG: true,
}).extend({
  name: z.string().trim().max(160).nullable(),
  /** null = the label doesn't say (a Bean stores false for that). */
  isDecaf: z.boolean().nullable().optional(),
});
export type BeanDraft = z.infer<typeof BeanDraft>;

/** POST /api/scan response (multipart field `image`). */
export const ScanResponse = z.object({
  profile: BeanDraft,
  /** Per-field confidence in [0, 1], keyed by BeanDraft field name. */
  confidence: FieldConfidence,
  /** `mock` returns a fixture; `claude` is the real vision extraction (phase 3). */
  mode: z.enum(['mock', 'claude']),
  /** Things the user should check (e.g. "roast date unreadable"). Show them on the review screen. */
  warnings: z.array(z.string()),
  /**
   * The label text each field was read from (verbatim, original language; may add a short note when
   * translated or derived), keyed by profile field. `null` = nothing printed. Show as "Read: '…'".
   * Optional: absent in older servers.
   */
  evidence: z.record(z.string(), z.string().nullable()).optional(),
  /** Profile fields that have a value but low confidence (< 0.6): flag them "Check this". */
  checkThis: z.array(z.string()).optional(),
});
export type ScanResponse = z.infer<typeof ScanResponse>;
