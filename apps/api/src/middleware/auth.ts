import { createMiddleware } from 'hono/factory';
import type { Config } from '../config';

/** The single user every request belongs to until real accounts exist (D2). */
export const DEV_USER_ID = '00000000-0000-4000-8000-000000000001';

export type AuthVars = { userId: string };

/**
 * Resolves the user for the request and stores it as `c.get('userId')`.
 * Every query filters on this id. To add accounts later, verify a session/JWT
 * here (e.g. `Authorization: Bearer …`) and set userId from it — routes don't change.
 */
export const auth = (config: Config) =>
  createMiddleware<{ Variables: AuthVars }>(async (c, next) => {
    switch (config.authMode) {
      case 'dev':
        c.set('userId', DEV_USER_ID);
        break;
    }
    await next();
  });
