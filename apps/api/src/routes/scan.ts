import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { SCAN_MIME_TYPES, SCAN_VISION_MAX_BYTES, SCAN_VISION_MIME_TYPES, ScanResponse } from '@beanz/shared';
import type { NormalisedExtraction } from '@beanz/model';
import type { AppEnv } from '../app';
import type { Config } from '../config';
import { HttpError } from '../errors';
import { MOCK_SCAN } from '../fixtures/scan-mock';
import { createClaudeVision, VisionError, type VisionClient, type VisionMediaType } from '../vision/claude';
import { refundScan, takeScan, utcDay } from '../vision/quota';
import { MalformedImageError, stripMetadata } from '../vision/strip-metadata';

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

/** One SDK client per config (per Worker isolate / Node process). */
const clients = new WeakMap<Config, VisionClient>();
function visionFor(config: Config): VisionClient {
  let client = clients.get(config);
  if (!client) {
    client = createClaudeVision({
      apiKey: config.anthropicApiKey!,
      model: config.visionModel,
      effort: config.visionEffort,
      timeoutMs: config.visionTimeoutMs,
    });
    clients.set(config, client);
  }
  return client;
}

const VISION_ERRORS: Record<VisionError['kind'], [502 | 503, 'upstream_error' | 'scan_not_configured', string]> = {
  timeout: [502, 'upstream_error', 'Reading the label took too long. Try again, or enter the details by hand.'],
  busy: [502, 'upstream_error', 'The label reader is busy right now. Try again in a minute.'],
  auth: [503, 'scan_not_configured', 'Scanning is not set up correctly yet. Enter the details by hand for now.'],
  refused: [502, 'upstream_error', 'The label reader could not process this photo. Try another photo.'],
  bad_output: [502, 'upstream_error', 'The label reader gave an unusable answer. Try again.'],
  failed: [502, 'upstream_error', 'Reading the label failed. Try again, or enter the details by hand.'],
};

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
    const deps = c.get('deps');
    const { config, db } = deps;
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

    // ---- Real extraction (VISION_MODE=claude) ----
    if (!config.anthropicApiKey && !deps.vision)
      throw new HttpError(503, 'scan_not_configured', 'Scanning is not set up yet. Enter the details by hand for now.');
    if (!(SCAN_VISION_MIME_TYPES as readonly string[]).includes(sniffed))
      throw new HttpError(415, 'unsupported_media_type', 'HEIC photos are not supported. Send the photo as JPEG.', {
        accepted: SCAN_VISION_MIME_TYPES,
      });
    if (image.size > SCAN_VISION_MAX_BYTES)
      throw new HttpError(413, 'payload_too_large', `Image must be at most ${SCAN_VISION_MAX_BYTES} bytes for scanning; send a smaller JPEG`);

    let bytes: Uint8Array;
    try {
      bytes = stripMetadata(new Uint8Array(await image.arrayBuffer()), sniffed as VisionMediaType);
    } catch (err) {
      if (err instanceof MalformedImageError)
        throw new HttpError(415, 'unsupported_media_type', 'The image file is damaged or incomplete');
      throw err;
    }

    const userId = c.get('userId');
    const day = utcDay();
    const used = await takeScan(db, userId, day);
    if (used > config.scanDailyLimit)
      throw new HttpError(
        429,
        'scan_limit_reached',
        `You've reached today's limit of ${config.scanDailyLimit} scans. Enter the details by hand, or scan again tomorrow.`,
        { limit: config.scanDailyLimit, resetsAt: new Date(Date.parse(day) + 86_400_000).toISOString() },
      );

    const started = Date.now();
    let result;
    try {
      result = await (deps.vision ?? visionFor(config)).extract({ bytes, mediaType: sniffed as VisionMediaType }, day);
    } catch (err) {
      if (!(err instanceof VisionError)) throw err;
      // Never log the key or the image: kind, upstream request id and timing only.
      console.error(
        `[api] scan failed: ${err.kind} (${err.message})${err.requestId ? ` request-id=${err.requestId}` : ''} after ${Date.now() - started} ms`,
      );
      // Nothing was billed for these, so don't count them against the daily cap.
      if (err.kind === 'auth' || err.kind === 'busy') await refundScan(db, userId, day).catch(() => {});
      const [status, code, message] = VISION_ERRORS[err.kind];
      throw new HttpError(status, code, message);
    }
    console.log(
      `[api] scan ok: model=${result.model} in=${result.usage.inputTokens} out=${result.usage.outputTokens} ${Date.now() - started} ms`,
    );

    const x = result.extraction;
    if (!x.isCoffeeBag)
      throw new HttpError(422, 'not_a_coffee_bag', "This doesn't look like a coffee bag label. Take a photo of the bag's label.");

    return c.json(toScanResponse(x));
  },
);

/**
 * Normalised extraction → ScanResponse. Extras (fields added to the Bean contract in 0005) are
 * flattened into `profile`/`confidence`. A field that still fails the contract is dropped (null,
 * confidence 0, with a warning) instead of failing the whole scan.
 */
export function toScanResponse(x: NormalisedExtraction): ScanResponse {
  const body = {
    mode: 'claude' as const,
    profile: { ...x.profile, ...x.extras } as Record<string, unknown>,
    // roastLevelBasis has no confidence of its own: it shares roastLevel's, so every profile key has one.
    confidence: { ...x.confidence, ...x.extrasConfidence, roastLevelBasis: x.confidence.roastLevel } as Record<string, number>,
    warnings: [...x.warnings],
    evidence: x.evidence,
    checkThis: x.checkThis,
  };
  let parsed = ScanResponse.safeParse(body);
  if (!parsed.success) {
    const bad = new Set(parsed.error.issues.filter((i) => i.path[0] === 'profile' && i.path.length > 1).map((i) => String(i.path[1])));
    for (const key of bad) {
      body.profile[key] = key === 'tastingNotes' ? [] : null;
      body.confidence[key] = 0;
      body.warnings.push(`Ignored an unreadable value for ${key}.`);
    }
    console.error(`[api] scan output: dropped invalid fields ${[...bad].join(', ') || '(none: envelope)'}`);
    parsed = ScanResponse.safeParse(body);
    if (!parsed.success) throw new HttpError(502, 'upstream_error', VISION_ERRORS.bad_output[2]);
  }
  return parsed.data;
}

const sameFamily = (sniffed: string, declared: string) =>
  sniffed === declared || (sniffed.startsWith('image/hei') && declared.startsWith('image/hei'));
