import { afterAll, beforeAll } from 'vitest';
import { ApiErrorBody, createApiClient } from '@beanz/shared';
import { createApp, type App, type AppDeps } from '../src/app';
import { testConfig, type Config } from '../src/config';
import { createDb, type DbHandle } from '../src/db/client';

/** Boots an in-memory PGlite, migrates it, and builds the app for one test file. */
export function useTestApp(overrides: Partial<Config> = {}, extraDeps: Partial<Pick<AppDeps, 'vision'>> = {}) {
  const ctx = {} as { app: App; handle: DbHandle; api: ReturnType<typeof createApiClient> };
  beforeAll(async () => {
    ctx.handle = await createDb({});
    await ctx.handle.migrate();
    ctx.app = createApp({ db: ctx.handle.db, dbKind: ctx.handle.kind, config: testConfig(overrides), ...extraDeps });
    ctx.api = createApiClient({
      baseUrl: 'http://test',
      fetch: (input, init) => Promise.resolve(ctx.app.request(input as string, init)),
    });
  });
  afterAll(async () => {
    await ctx.handle?.close();
  });
  return ctx;
}

export const json = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** Parses an error response body (asserting the contract shape). */
export async function errorOf(res: Response) {
  return ApiErrorBody.parse(await res.json()).error;
}
