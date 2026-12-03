import { z } from 'zod';
import {
  Bag,
  BagCreate,
  type BagListQuery,
  BagUpdate,
  Bean,
  BeanCreate,
  type BeanListQuery,
  BeanUpdate,
  Machine,
  MachineCreate,
  MachineUpdate,
  PageResponse,
  Shot,
  ShotCreate,
  type ShotListQuery,
  ShotUpdate,
} from './entities';
import { ApiError, ApiErrorBody } from './errors';
import { ScanResponse } from './scan';
import { SyncRequest, SyncResponse } from './sync';

export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string(),
  db: z.enum(['pglite', 'postgres']),
  visionMode: z.enum(['mock', 'claude']),
  /**
   * False when VISION_MODE=claude but no ANTHROPIC_API_KEY is configured: /api/scan would answer
   * 503 `scan_not_configured`, so the app can offer manual entry up front. Optional for old servers.
   */
  scanReady: z.boolean().optional(),
  time: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

export interface ApiClientOptions {
  /** e.g. '' (same origin / Vite proxy) or 'https://api.example.com'. No trailing slash needed. */
  baseUrl: string;
  /** Defaults to globalThis.fetch. Inject for tests or Hono's `app.request`. */
  fetch?: typeof fetch;
  /** Extra headers on every request (later: Authorization). */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(opts: ApiClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const doFetch = opts.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  async function request<S extends z.ZodType | null, T = S extends z.ZodType ? z.output<S> : void>(
    method: string,
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json', ...(await opts.headers?.()) };
    let payload: RequestInit['body'];
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { method, headers, body: payload });
    } catch (e) {
      throw new ApiError(0, 'network_error', e instanceof Error ? e.message : 'Network error');
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      const parsed = ApiErrorBody.safeParse(json);
      if (parsed.success) {
        const { code, message, details } = parsed.data.error;
        throw new ApiError(res.status, code, message, details);
      }
      throw new ApiError(res.status, 'http_error', `HTTP ${res.status}`);
    }
    if (!schema) return json as T;
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new ApiError(res.status, 'invalid_response', 'Response did not match the contract', parsed.error.issues);
    return parsed.data as T;
  }

  const MachineList = z.object({ items: z.array(Machine) });

  const qs = (params: Record<string, string | number | undefined> = {}) => {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
    return entries.length ? `?${new URLSearchParams(entries.map(([k, v]): [string, string] => [k, String(v)])).toString()}` : '';
  };

  /** CRUD for a paged entity (beans, bags, shots). */
  function resource<T extends z.ZodType, C, U, Q extends { [K in keyof Q]?: string | number }>(
    path: string,
    item: T,
  ) {
    const Page = PageResponse(item);
    const one = (id: string) => `${path}/${encodeURIComponent(id)}`;
    return {
      /** One page, newest first. Pass `nextCursor` back as `cursor` for the next page. */
      list: (query?: Q) => request('GET', `${path}${qs(query as Record<string, string | number | undefined>)}`, Page),
      get: (id: string) => request('GET', one(id), item),
      create: (input: C) => request('POST', path, item, input),
      update: (id: string, patch: U) => request('PATCH', one(id), item, patch),
      delete: (id: string) => request('DELETE', one(id), null),
    };
  }

  return {
    health: () => request('GET', '/api/health', HealthResponse),
    machines: {
      list: () => request('GET', '/api/machines', MachineList).then((r) => r.items),
      get: (id: string) => request('GET', `/api/machines/${encodeURIComponent(id)}`, Machine),
      create: (input: z.input<typeof MachineCreate>) => request('POST', '/api/machines', Machine, input),
      update: (id: string, patch: MachineUpdate) =>
        request('PATCH', `/api/machines/${encodeURIComponent(id)}`, Machine, patch),
      delete: (id: string) => request('DELETE', `/api/machines/${encodeURIComponent(id)}`, null),
    },
    beans: resource<typeof Bean, z.input<typeof BeanCreate>, BeanUpdate, BeanListQuery>('/api/beans', Bean),
    bags: resource<typeof Bag, z.input<typeof BagCreate>, BagUpdate, BagListQuery>('/api/bags', Bag),
    shots: resource<typeof Shot, z.input<typeof ShotCreate>, ShotUpdate, ShotListQuery>('/api/shots', Shot),
    /** Upload a label photo (Blob/File). Returns an unsaved draft for the user to confirm. */
    scan: (image: Blob, filename = 'label.jpg') => {
      const form = new FormData();
      form.append('image', image, filename);
      return request('POST', '/api/scan', ScanResponse, form);
    },
    sync: (req: SyncRequest) => request('POST', '/api/sync', SyncResponse, req),
  };
}
