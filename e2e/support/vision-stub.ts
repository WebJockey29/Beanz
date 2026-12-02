import { createClaudeVision, type VisionClient } from '../../apps/api/src/vision/claude';

/**
 * A recorded Claude Messages answer for `VISION_MODE=claude` without a key or network: the real
 * Anthropic SDK and the real `@beanz/model` extraction spec (`normalise`) run; only `fetch` is
 * replaced at the boundary. Nothing leaves the machine.
 */

type Field = { value: unknown; confidence: number; evidence: string | null };
const f = (value: unknown, confidence: number, evidence: string | null): Field => ({ value, confidence, evidence });

/** A specialty bag label read by the model; `variety` and `process` read with low confidence. */
export const RECORDED_EXTRACTION = {
  isCoffeeBag: true,
  unreadable: [],
  labelLanguage: 'en',
  fields: {
    name: f('Kiamabara AA', 0.94, 'KIAMABARA AA'),
    roaster: f('Example Roastery', 0.96, 'EXAMPLE ROASTERY'),
    origin: f('Kenya', 0.98, 'KENYA'),
    region: f('Nyeri', 0.9, 'Nyeri County'),
    producer: f('Kiamabara Factory', 0.88, 'Kiamabara Factory'),
    altitude: f({ min: 1700, max: 1900, unit: 'm' }, 0.85, '1700–1900 m'),
    variety: f('SL28', 0.45, 'SL2B / SL34?'),
    species: f('arabica', 0.7, '100% Arabica'),
    robustaPct: f(0, 0.7, '100% Arabica'),
    process: f('washed', 0.5, 'W-shed'),
    roastLevel: { value: 'light', confidence: 0.9, evidence: 'LIGHT', basis: 'stated' },
    roastDegree: f(null, 0.1, null),
    roastDate: f('2026-11-25', 0.9, 'Roasted 25.11.2026'),
    bestBefore: f(null, 0.1, null),
    isDecaf: f(false, 0.85, null),
    isBlend: f(false, 0.8, 'Single origin'),
    tastingNotes: f(['Blackcurrant', 'Grapefruit'], 0.88, 'Blackcurrant · Grapefruit'),
    brewMethod: f('omni', 0.7, 'Omni roast'),
    netWeightG: f(250, 0.95, '250 g'),
  },
};

export const NOT_A_BAG_EXTRACTION = { ...RECORDED_EXTRACTION, isCoffeeBag: false, fields: RECORDED_EXTRACTION.fields };

const message = (raw: unknown) => ({
  id: 'msg_e2e',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: JSON.stringify(raw) }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  stop_details: null,
  usage: { input_tokens: 1700, output_tokens: 420, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': `req_e2e_${status}`, 'retry-after-ms': '5' } });

export type UpstreamAnswer = 'ok' | 'not_a_bag' | 'overloaded' | 'bad_key' | 'refusal';

/**
 * A VisionClient over the real SDK with a scripted upstream. `next` decides the answer for each
 * Messages request; `requests` counts the requests that reached "Anthropic" (retries included).
 */
export function stubVision(next: () => UpstreamAnswer = () => 'ok') {
  const state = { requests: 0, lastBody: null as Record<string, unknown> | null };
  const fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    state.requests++;
    state.lastBody = JSON.parse(String(init?.body));
    switch (next()) {
      case 'ok':
        return json(200, message(RECORDED_EXTRACTION));
      case 'not_a_bag':
        return json(200, message(NOT_A_BAG_EXTRACTION));
      case 'overloaded':
        return json(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
      case 'bad_key':
        return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      case 'refusal':
        return json(200, { ...message({}), content: [], stop_reason: 'refusal' });
    }
  }) as typeof globalThis.fetch;
  const vision: VisionClient = createClaudeVision({ apiKey: 'sk-ant-e2e-not-a-real-key', model: 'claude-opus-5-5', effort: 'low', timeoutMs: 10_000, fetch });
  return { vision, state };
}
