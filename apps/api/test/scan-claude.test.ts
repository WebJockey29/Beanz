// POST /api/scan with VISION_MODE=claude. The Anthropic SDK runs for real; only `fetch` is faked at
// the boundary, so these tests pin the exact request the SDK sends and how every outcome maps
// to the API's error contract.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ScanResponse } from '@beanz/shared';
import { apiCompatibleSchema, createClaudeVision, VISION_MAX_TOKENS } from '../src/vision/claude';
import { BEAN_EXTRACTION, TODAY_PLACEHOLDER } from '@beanz/model';
// The prediction-model agent's realistic raw outputs (read-only reuse keeps these tests in step with the spec).
import { NOT_COFFEE, SPECIALTY } from '../../../packages/model/test/fixtures/extraction';
import { utcDay } from '../src/vision/quota';
import { errorOf, useTestApp } from './helpers';

const FIXTURE = new Uint8Array(readFileSync(new URL('../../../e2e/fixtures/bag-synthetic.jpg', import.meta.url)));
const KEY = 'sk-ant-test-not-a-real-key';
const MODEL = 'claude-opus-5-5';

const rawExtraction = (isCoffeeBag = true) => (isCoffeeBag ? SPECIALTY : NOT_COFFEE);

function message(body: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content: [{ type: 'text', text: JSON.stringify(rawExtraction()) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 1700, output_tokens: 420, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    ...body,
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': `req_${status}`, ...headers },
  });
const apiError = (status: number, type: string) =>
  // retry-after-ms keeps the SDK's backoff short in tests.
  json(status, { type: 'error', error: { type, message: 'x' } }, { 'retry-after-ms': '5' });

/** Fake fetch: answers from a queue (the last entry repeats) and records every request. */
const fake = {
  queue: [] as (() => Response | Promise<Response>)[],
  calls: [] as { url: string; headers: Headers; body: Record<string, unknown> }[],
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    fake.calls.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    const next = fake.queue.length > 1 ? fake.queue.shift()! : fake.queue[0]!;
    const res = next();
    // Honour aborts (the SDK's timeout) for responses that never arrive.
    return init?.signal
      ? Promise.race([
          res,
          new Promise<Response>((_, reject) =>
            init.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))),
          ),
        ])
      : res;
  }) as typeof fetch,
  reset(...responses: (() => Response | Promise<Response>)[]) {
    fake.queue = responses;
    fake.calls = [];
  },
};

function upload(bytes: Uint8Array, type = 'image/jpeg') {
  const form = new FormData();
  form.append('image', new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), 'label.jpg');
  return { method: 'POST', body: form };
}

const vision = createClaudeVision({ apiKey: KEY, model: MODEL, effort: 'low', timeoutMs: 200, fetch: fake.fetch });

describe('POST /api/scan (claude mode)', () => {
  const t = useTestApp({ visionMode: 'claude', anthropicApiKey: KEY, scanDailyLimit: 100 }, { vision });
  beforeEach(() => fake.reset(() => json(200, message())));

  it('sends the exact Messages request: model, image block, schema, prompts, fallback', async () => {
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(200);
    expect(fake.calls).toHaveLength(1);
    const { url, headers, body } = fake.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`); // SDK 1.x sends the API key as a Bearer token
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(body.model).toBe(MODEL);
    expect(body.max_tokens).toBe(VISION_MAX_TOKENS);
    expect(body.fallbacks).toBe('default');
    expect(body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: apiCompatibleSchema(BEAN_EXTRACTION.jsonSchema) },
    });
    expect(body).not.toHaveProperty('tool_choice'); // forced tool use is a 400 on Opus 5.5
    expect(body).not.toHaveProperty('thinking'); // can't be disabled on Opus 5.5; effort controls it
    expect(body.system).toBe(BEAN_EXTRACTION.systemPrompt);
    const [msg] = body.messages as { role: string; content: Record<string, any>[] }[];
    expect(msg!.role).toBe('user');
    expect(msg!.content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(FIXTURE).toString('base64') },
    });
    expect(msg!.content[1]).toEqual({
      type: 'text',
      text: BEAN_EXTRACTION.userPrompt.replaceAll(TODAY_PLACEHOLDER, utcDay()),
    });
    expect(msg!.content[1]!.text).not.toContain(TODAY_PLACEHOLDER);
  });

  it('returns the normalised profile as a ScanResponse', async () => {
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    const body = ScanResponse.parse(await res.json());
    expect(body.mode).toBe('claude');
    expect(body.profile).toMatchObject({
      roaster: 'Square Mile Coffee Roasters',
      origin: 'Ethiopia',
      process: 'washed',
      roastLevel: 'light',
      // extraction v1 fields, flattened from `extras`
      producer: 'Konga Washing Station',
      altitudeRangeM: [1800, 2100],
      altitudeM: 1950,
      roastDegree: 78,
      roastDegreeScale: 'agtron',
      roastLevelBasis: 'stated',
      intendedUse: 'filter',
      netWeightG: 250,
      isDecaf: false,
    });
    expect(body.confidence.origin).toBe(0.99);
    expect(body.confidence.netWeightG).toBe(0.95);
    for (const key of Object.keys(body.profile)) expect(body.confidence[key], key).toBeTypeOf('number');
    expect(body.evidence?.roastLevel).toBe('LIGHT ROAST');
    expect(body.checkThis).toEqual(expect.any(Array));
  });

  it('strips EXIF/GPS before sending the image', async () => {
    // SOI, APP1 "Exif" carrying a fake GPS payload, then the fixture's segments.
    const secret = new TextEncoder().encode('Exif\0\0GPS 51.5N 0.12W');
    const app1 = new Uint8Array([0xff, 0xe1, 0, secret.length + 2, ...secret]);
    const withExif = new Uint8Array([...FIXTURE.subarray(0, 2), ...app1, ...FIXTURE.subarray(2)]);
    expect((await t.app.request('/api/scan', upload(withExif))).status).toBe(200);
    const sent = Buffer.from((fake.calls[0]!.body.messages as any)[0].content[0].source.data, 'base64');
    expect(sent.includes(Buffer.from('GPS 51.5N'))).toBe(false);
    expect(new Uint8Array(sent)).toEqual(FIXTURE); // exactly the original minus APP1
  });

  it('422 not_a_coffee_bag when the model says the photo is not a coffee label', async () => {
    fake.reset(() => json(200, message({ content: [{ type: 'text', text: JSON.stringify(rawExtraction(false)) }] })));
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('not_a_coffee_bag');
  });

  it('retries once on 529 overloaded, then succeeds', async () => {
    fake.reset(
      () => apiError(529, 'overloaded_error'),
      () => json(200, message()),
    );
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(200);
    expect(fake.calls).toHaveLength(2);
  });

  it.each([
    [429, 'rate_limit_error'],
    [500, 'api_error'],
    [529, 'overloaded_error'],
  ])('%i twice → exactly one retry, then 502 upstream_error', async (status, type) => {
    fake.reset(() => apiError(status, type));
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(502);
    expect((await errorOf(res)).code).toBe('upstream_error');
    expect(fake.calls).toHaveLength(2);
  });

  it('does not retry a 400', async () => {
    fake.reset(() => apiError(400, 'invalid_request_error'));
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(502);
    expect(fake.calls).toHaveLength(1);
  });

  it.each([401, 403])('%i (bad key) → 503 scan_not_configured, no retry', async (status) => {
    fake.reset(() => apiError(status, status === 401 ? 'authentication_error' : 'permission_error'));
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('scan_not_configured');
    expect(fake.calls).toHaveLength(1);
  });

  it('times out (per attempt), retries once, then 502', async () => {
    fake.reset(() => new Promise<Response>(() => {}));
    const started = Date.now();
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(502);
    expect((await errorOf(res)).message).toMatch(/too long/);
    expect(fake.calls).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('a refusal → 502 upstream_error', async () => {
    fake.reset(() =>
      json(200, message({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null, explanation: null } })),
    );
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(502);
  });

  it('truncated / non-JSON output → 502 upstream_error', async () => {
    fake.reset(() => json(200, message({ content: [{ type: 'text', text: '{"isCoffeeBag": tr' }] })));
    expect((await t.app.request('/api/scan', upload(FIXTURE))).status).toBe(502);
    fake.reset(() => json(200, message({ stop_reason: 'max_tokens' })));
    expect((await t.app.request('/api/scan', upload(FIXTURE))).status).toBe(502);
  });

  it('HEIC → 415 asking for JPEG (cannot be converted on Workers)', async () => {
    const heic = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0, 0, 0, 0, 0]);
    const res = await t.app.request('/api/scan', upload(heic, 'image/heic'));
    expect(res.status).toBe(415);
    const err = await errorOf(res);
    expect(err.code).toBe('unsupported_media_type');
    expect(err.message).toMatch(/JPEG/);
    expect(fake.calls).toHaveLength(0);
  });

  it('a damaged JPEG → 415 without calling the model', async () => {
    const res = await t.app.request('/api/scan', upload(FIXTURE.subarray(0, 300)));
    expect(res.status).toBe(415);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('POST /api/scan daily cap (SCAN_DAILY_LIMIT)', () => {
  const t = useTestApp({ visionMode: 'claude', anthropicApiKey: KEY, scanDailyLimit: 2 }, { vision });
  beforeEach(() => fake.reset(() => json(200, message())));

  it('allows the limit, then 429 scan_limit_reached without calling the model', async () => {
    expect((await t.app.request('/api/scan', upload(FIXTURE))).status).toBe(200);
    // A failure that cost nothing (overloaded) is refunded and doesn't count.
    fake.reset(() => apiError(529, 'overloaded_error'));
    expect((await t.app.request('/api/scan', upload(FIXTURE))).status).toBe(502);
    fake.reset(() => json(200, message()));
    expect((await t.app.request('/api/scan', upload(FIXTURE))).status).toBe(200);
    const res = await t.app.request('/api/scan', upload(FIXTURE));
    expect(res.status).toBe(429);
    const err = await errorOf(res);
    expect(err.code).toBe('scan_limit_reached');
    expect(err.details).toMatchObject({ limit: 2 });
    expect(fake.calls).toHaveLength(1); // only the 2nd successful scan reached fetch after the reset
  });
});

describe('apiCompatibleSchema', () => {
  it('drops constraints structured outputs reject, keeps property names', () => {
    expect(
      apiCompatibleSchema({
        type: 'object',
        properties: { minimum: { type: 'integer', minimum: 0, maximum: 5000 }, s: { type: 'string', maxLength: 3 } },
      }),
    ).toEqual({ type: 'object', properties: { minimum: { type: 'integer' }, s: { type: 'string' } } });
  });
});
