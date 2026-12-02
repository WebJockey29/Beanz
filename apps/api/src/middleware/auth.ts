import { createMiddleware } from 'hono/factory';
import type { Config } from '../config';
import { errorJson } from '../errors';

/**
 * The single user every request belongs to until real accounts exist (D2). In AUTH_MODE=token
 * this is the owner: a valid access token acts as this user.
 */
export const DEV_USER_ID = '00000000-0000-4000-8000-000000000001';

export type AuthVars = { userId: string };

/** Paths reachable without credentials in AUTH_MODE=token (uptime checks, "is the server up?"). */
const PUBLIC = new Set(['/api/health']);

const enc = new TextEncoder();

/** Compares two secrets in time independent of their content (SHA-256 both, then XOR). */
async function sameSecret(a: string, b: string) {
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i]! ^ v[i]!;
  return diff === 0;
}

/**
 * Resolves the user for the request and stores it as `c.get('userId')`.
 * Every query filters on this id. Accounts later: add a mode that verifies a session/JWT from
 * the same `Authorization: Bearer …` header and sets userId from it; routes don't change.
 */
export const auth = (config: Config) =>
  createMiddleware<{ Variables: AuthVars }>(async (c, next) => {
    switch (config.authMode) {
      case 'dev':
        c.set('userId', DEV_USER_ID);
        break;
      case 'token': {
        if (c.req.method === 'OPTIONS' || (c.req.method === 'GET' && PUBLIC.has(c.req.path))) break;
        const header = c.req.header('authorization') ?? '';
        const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
        if (!m || !config.appAccessToken || !(await sameSecret(m[1]!, config.appAccessToken))) {
          c.header('WWW-Authenticate', 'Bearer realm="beanz"');
          return errorJson(c, 401, 'unauthorized', m ? 'Invalid access token' : 'Missing access token');
        }
        c.set('userId', DEV_USER_ID);
        break;
      }
    }
    await next();
  });
