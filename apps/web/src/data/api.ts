import { ApiError, createApiClient } from '@beanz/shared';
import { API_BASE_URL, authHeaders } from '../lib/access';

/** The typed API client (loaded lazily with the sync engine, so zod stays out of the entry chunk). */
export const apiClient = createApiClient({ baseUrl: API_BASE_URL, headers: authHeaders });

export type AccessCheck = { ok: true } | { ok: false; reason: 'invalid' | 'offline' | 'server' };

/**
 * Check a code before saving it: `GET /api/health` needs no token, so it tells "offline / server
 * down" apart from "wrong code"; then an authenticated read-only call with the candidate code.
 */
export async function checkAccessCode(code: string, fetchImpl?: typeof fetch): Promise<AccessCheck> {
  const probe = createApiClient({ baseUrl: API_BASE_URL, fetch: fetchImpl, headers: () => ({ authorization: `Bearer ${code}` }) });
  try {
    await probe.health();
  } catch (e) {
    return { ok: false, reason: e instanceof ApiError && e.status !== 0 ? 'server' : 'offline' };
  }
  try {
    await probe.machines.list();
    return { ok: true };
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return { ok: false, reason: 'invalid' };
    return { ok: false, reason: e instanceof ApiError && e.status !== 0 ? 'server' : 'offline' };
  }
}
