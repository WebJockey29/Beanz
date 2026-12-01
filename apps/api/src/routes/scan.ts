import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { SCAN_MIME_TYPES } from '@beanz/shared';
import type { AppEnv } from '../app';
import { HttpError } from '../errors';
import { MOCK_SCAN } from '../fixtures/scan-mock';

/** Sniff the real image type from magic bytes; never trust the declared MIME alone. */
export function sniffImageType(bytes: Uint8Array): (typeof SCAN_MIME_TYPES)[number] | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, len: number) => String.fromCharCode(...bytes.subarray(from, from + len));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x89 && ascii(1, 3) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (['heic', 'heix', 'heim', 'heis'].includes(brand)) return 'image/heic';
    if (['mif1', 'msf1', 'heif'].includes(brand)) return 'image/heif';
  }
  return null;
}

export const scanRoutes = new Hono<AppEnv>().post(
  '/',
  // Multipart overhead allowance on top of the image cap.
  async (c, next) => {
    const max = c.get('deps').config.scanMaxBytes;
    return bodyLimit({
      maxSize: max + 64 * 1024,
      onError: () => {
        throw new HttpError(413, 'payload_too_large', `Image must be at most ${max} bytes`);
      },
    })(c, next);
  },
  async (c) => {
    const { config } = c.get('deps');
    if (!(c.req.header('content-type') ?? '').startsWith('multipart/form-data'))
      throw new HttpError(415, 'unsupported_media_type', 'Send the label photo as multipart/form-data field "image"');

    const form = await c.req.parseBody();
    const image = form['image'];
    if (!(image instanceof File)) throw new HttpError(400, 'validation_error', 'Missing file field "image"');
    if (image.size === 0) throw new HttpError(400, 'validation_error', 'Image is empty');
    if (image.size > config.scanMaxBytes)
      throw new HttpError(413, 'payload_too_large', `Image must be at most ${config.scanMaxBytes} bytes`);

    const head = new Uint8Array(await image.slice(0, 16).arrayBuffer());
    const sniffed = sniffImageType(head);
    if (!sniffed || !(SCAN_MIME_TYPES as readonly string[]).includes(image.type) || !sameFamily(sniffed, image.type))
      throw new HttpError(415, 'unsupported_media_type', `Image must be one of: ${SCAN_MIME_TYPES.join(', ')}`);

    if (config.visionMode === 'mock') return c.json(MOCK_SCAN);

    // TODO(phase 3): real extraction. Steps, in order:
    //  1. Strip EXIF/GPS (re-encode) — the image is never stored or logged as-is.
    //  2. Call the Claude vision API with the schema + prompt from
    //     packages/model/src/extraction (invoke the `claude-api` skill first for
    //     current model ids / structured-output usage); timeout + 1 retry.
    //  3. Validate the result with ScanResponse, map to per-field confidence.
    //  Requires ANTHROPIC_API_KEY (server-side only). Until then: 501.
    throw new HttpError(501, 'not_implemented', 'Vision extraction is not implemented yet; set VISION_MODE=mock');
  },
);

const sameFamily = (sniffed: string, declared: string) =>
  sniffed === declared || (sniffed.startsWith('image/hei') && declared.startsWith('image/hei'));
