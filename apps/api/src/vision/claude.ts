// Claude vision client for POST /api/scan. Uses the official SDK (@anthropic-ai/sdk supports
// Cloudflare Workers: it only needs fetch). Server-side only: the key never leaves the API.
//
// Request: system prompt + [image, user prompt] from the extraction spec, JSON output constrained
// to the spec's schema via structured outputs (`output_config.format`). Forced tool use
// (`tool_choice: any|tool`) is rejected by Claude Opus 5.5, so structured outputs it is.
import Anthropic from '@anthropic-ai/sdk';
import { BEAN_EXTRACTION, ExtractionValidationError, TODAY_PLACEHOLDER, type NormalisedExtraction } from '@beanz/model';

export type VisionMediaType = 'image/jpeg' | 'image/png' | 'image/webp';
export type VisionEffort = 'low' | 'medium' | 'high';

export interface VisionImage {
  bytes: Uint8Array;
  mediaType: VisionMediaType;
}

export interface VisionResult {
  /** The extraction spec's normalised output (profile, extras, confidences, evidence, checkThis, warnings). */
  extraction: NormalisedExtraction;
  /** The model that actually answered (differs from the configured one after a server-side fallback). */
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** Why the vision call failed, already mapped to the API's error contract by the route. */
export type VisionFailure =
  | 'timeout' // no answer within the timeout (after the retry)
  | 'busy' // 429 / 529 overloaded / 5xx after the retry
  | 'auth' // key missing/invalid, no credit, or no access to the model
  | 'refused' // stop_reason refusal
  | 'bad_output' // truncated or non-JSON output
  | 'failed'; // anything else (400s, network)

export class VisionError extends Error {
  constructor(
    readonly kind: VisionFailure,
    message: string,
    /** Upstream request id, safe to log (helps Anthropic support). */
    readonly requestId?: string,
  ) {
    super(message);
  }
}

export interface VisionClient {
  extract(image: VisionImage, today: string): Promise<VisionResult>;
}

export interface ClaudeVisionOptions {
  apiKey: string;
  model: string;
  effort: VisionEffort;
  /** Per-attempt timeout in ms. One retry, so the worst case is ~2× this plus the backoff. */
  timeoutMs: number;
  /** Retries on 408/409/429/5xx/overloaded and connection errors/timeouts (SDK backoff, honours retry-after). */
  maxRetries?: number;
  /** Test seam: replaces the global fetch. */
  fetch?: typeof fetch;
  baseURL?: string;
}

/** Output budget: thinking (always on for Opus 5.5) plus a small JSON object. */
export const VISION_MAX_TOKENS = 8000;

/** Keywords structured outputs don't support; the schema keeps its meaning without them (normalise() re-checks ranges). */
const UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems']);

export function apiCompatibleSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(apiCompatibleSchema);
  if (schema === null || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (UNSUPPORTED.has(k) && typeof v !== 'object') continue;
    // `properties` maps names to schemas: recurse into the values, never drop a property name.
    out[k] =
      k === 'properties' && v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([p, s]) => [p, apiCompatibleSchema(s)]))
        : apiCompatibleSchema(v);
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function createClaudeVision(opts: ClaudeVisionOptions): VisionClient {
  const client = new Anthropic({
    apiKey: opts.apiKey,
    timeout: opts.timeoutMs,
    maxRetries: opts.maxRetries ?? 1,
    // The SDK must never log request details; the route logs status codes and request ids only.
    logLevel: 'off',
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    // Explicit, so a stray ANTHROPIC_BASE_URL in the environment can never redirect the key.
    baseURL: opts.baseURL ?? 'https://api.anthropic.com',
  });
  const spec = BEAN_EXTRACTION;
  const schema = apiCompatibleSchema(spec.jsonSchema) as Record<string, unknown>;

  return {
    async extract(image, today) {
      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await client.beta.messages.create({
          model: opts.model,
          max_tokens: VISION_MAX_TOKENS,
          // Server-side fallback on a policy decline ("default" = the model's own fallback chain;
          // on a model without fallbacks the request just runs alone).
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: opts.effort, format: { type: 'json_schema', schema } },
          system: spec.systemPrompt,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: toBase64(image.bytes) } },
                { type: 'text', text: spec.userPrompt.replaceAll(TODAY_PLACEHOLDER, today) },
              ],
            },
          ],
        });
      } catch (err) {
        throw mapSdkError(err);
      }

      if (message.stop_reason === 'refusal')
        throw new VisionError('refused', `Model declined (${message.stop_details?.category ?? 'no category'})`);
      if (message.stop_reason === 'max_tokens') throw new VisionError('bad_output', 'Output was cut off at max_tokens');
      const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new VisionError('bad_output', 'Model output was not JSON');
      }
      let extraction: NormalisedExtraction;
      try {
        extraction = spec.normalise(raw, { today });
      } catch (err) {
        if (err instanceof ExtractionValidationError)
          throw new VisionError('bad_output', `Output failed the extraction schema (${err.issues.length} issues)`);
        throw err;
      }
      return {
        extraction,
        model: message.model,
        usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      };
    },
  };
}

function mapSdkError(err: unknown): VisionError {
  if (err instanceof VisionError) return err;
  const requestId = err instanceof Anthropic.APIError ? (err.requestID ?? undefined) : undefined;
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new VisionError('timeout', 'Vision request timed out');
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.PaymentRequiredError)
    return new VisionError('auth', `Vision API rejected the key (${err.status})`, requestId);
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError)
    return new VisionError('busy', `Vision API busy (${err.status})`, requestId);
  if (err instanceof Anthropic.APIError)
    return new VisionError('failed', `Vision API error ${err.status ?? 'network'}`, requestId);
  return new VisionError('failed', 'Vision call failed');
}
