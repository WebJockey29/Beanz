/**
 * API location and the device's access code (docs/CONTRACTS.md §5, docs/HOSTING.md).
 *
 * Kept free of `@beanz/shared` imports on purpose: this module is in the initial bundle, the
 * typed client (and zod) load lazily with the sync engine.
 */

/**
 * Optional absolute API URL (`VITE_API_URL` or `VITE_API_BASE_URL`), only needed when the API is
 * hosted on a different origin (e.g. the Cloudflare Workers alternative). Empty = same origin: the
 * default on Vercel, and the Vite dev proxy forwards `/api` in dev and tests.
 */
export const API_BASE_URL = (
  ((import.meta.env.VITE_API_URL as string | undefined) || (import.meta.env.VITE_API_BASE_URL as string | undefined) || '') as string
)
  .trim()
  .replace(/\/+$/, '');

export const ACCESS_TOKEN_KEY = 'beanz.accessToken';

/** Fallback when localStorage is blocked (the code then lasts for this session). */
let memoryToken: string | null = null;

/** The stored code, or null (no storage, private mode, nothing saved). */
export function getAccessToken(): string | null {
  try {
    return globalThis.localStorage?.getItem(ACCESS_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null): void {
  try {
    if (token) globalThis.localStorage?.setItem(ACCESS_TOKEN_KEY, token);
    else globalThis.localStorage?.removeItem(ACCESS_TOKEN_KEY);
  } catch {
    // Storage blocked: the code lasts for this session only (headers read it from memory below).
  }
  memoryToken = token;
}

export const hasAccessToken = () => !!(getAccessToken() ?? memoryToken);

/** Authorization header for every API call (none when no code is saved: dev needs none). */
export function authHeaders(): Record<string, string> {
  const token = getAccessToken() ?? memoryToken;
  return token ? { authorization: `Bearer ${token}` } : {};
}

/**
 * Accepts what people actually paste: the bare code, the code with spaces or line breaks around
 * it, or the whole one-time link (`https://…/#token=…`). Returns '' when nothing usable is left.
 */
export function normalizeAccessCode(input: string): string {
  const s = input.trim();
  const m = /[#&?]token=([^&\s#]+)/.exec(s);
  const raw = m ? m[1]! : s;
  let code = raw;
  try {
    code = decodeURIComponent(raw);
  } catch {
    // keep as typed
  }
  return code.replace(/\s+/g, '');
}

/**
 * One-time link: `https://<app>/#token=…` saves the code and strips it from the address bar
 * (a hash is never sent to a server, and replaceState keeps it out of history). Returns true if
 * a code was captured.
 */
export function captureTokenFromHash(loc: Pick<Location, 'hash' | 'pathname' | 'search'> = window.location, hist: Pick<History, 'replaceState'> = window.history): boolean {
  const hash = loc.hash.replace(/^#/, '');
  if (!hash) return false;
  const params = new URLSearchParams(hash);
  const token = params.get('token');
  if (token === null) return false;
  const code = normalizeAccessCode(token);
  if (code) setAccessToken(code);
  params.delete('token');
  const rest = params.toString();
  hist.replaceState(null, '', loc.pathname + loc.search + (rest ? `#${rest}` : ''));
  return !!code;
}
