import { z } from 'zod';
import { BeanFields, FieldConfidence } from './entities';

export const SCAN_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;
/** Default server-side upload cap (bytes); the server may be configured lower. */
export const SCAN_MAX_BYTES_DEFAULT = 8 * 1024 * 1024;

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
}).extend({ name: z.string().trim().max(160).nullable() });
export type BeanDraft = z.infer<typeof BeanDraft>;

/** POST /api/scan response (multipart field `image`). */
export const ScanResponse = z.object({
  profile: BeanDraft,
  /** Per-field confidence in [0, 1], keyed by BeanDraft field name. */
  confidence: FieldConfidence,
  /** `mock` returns a fixture; `claude` is the real vision extraction (phase 3). */
  mode: z.enum(['mock', 'claude']),
  warnings: z.array(z.string()),
});
export type ScanResponse = z.infer<typeof ScanResponse>;
