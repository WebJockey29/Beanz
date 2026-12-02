import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { sql } from 'drizzle-orm';
import { createApp, type AppDeps } from '../../apps/api/src/app';
import { testConfig, type Config } from '../../apps/api/src/config';
import { createDb, type DbHandle } from '../../apps/api/src/db/client';
import { E2E_ACCESS_TOKEN, PORTS, url } from './constants';

export { E2E_ACCESS_TOKEN, PORTS };

/** Projects whose tests get a private API (`api` fixture). `prod` runs it in AUTH_MODE=token. */
const ISOLATED_API_PROJECTS = new Set(['phone', 'prod']);

/** Failure screenshots also go here (outside the repo) so the manager can open them. */
export const SHOT_DIR = process.env.E2E_SHOT_DIR ?? '/tmp/claude-0/-home-user-Beanz/1ca5e01c-64fd-5e97-a6a2-ee1c49e55af9/scratchpad/e2e';

/**
 * Console noise that is not a product bug. Keep this list short and explain every entry.
 */
const IGNORED_CONSOLE = [
  // Chromium prints this for the dev server's HMR socket when a test tears the page down mid-connect.
  /WebSocket connection to 'ws:\/\/localhost:\d+\/.*' failed/,
  // Chromium logs every failed fetch while the context is offline / the API is deliberately down.
  /Failed to load resource: net::ERR_(INTERNET_DISCONNECTED|CONNECTION_REFUSED|FAILED)/,
  // `prod` project (AUTH_MODE=token): a device without a (valid) access code gets 401 by design
  // until the code is entered. Only the token-mode servers can answer 401.
  /Failed to load resource: the server responded with a status of 401/,
];

/**
 * A private Beanz API for one test: the real Hono app (apps/api/src/app.ts) on its own
 * in-memory PGlite, reached by routing the browser context's `/api/*` requests into
 * `app.fetch`. One app per worker (PGlite boot ≈ 1.5 s), emptied before every test, so each
 * test starts with an empty server and a fresh browser context (= empty IndexedDB).
 *
 * In-flight requests are tracked per worker: the next test's TRUNCATE waits for them, so a
 * late sync from the previous test's page can never write into the next test's server, and a
 * request whose browser context closed mid-flight is dropped quietly.
 *
 * The shared HTTP server on :8787 (playwright.config.ts) is used by the `api` project and, read
 * only, by the Vite-proxy smoke check. The J4 "real wire" test gets its own HTTP server
 * (`startHttpApi`) because :8787 is one shared account: a new device there already finds
 * other tests' machines.
 */
export type IsolatedApi = {
  /** Route this context's `/api/*` to the private app (done for the default context already). */
  attach(context: BrowserContext): Promise<void>;
  /** `true`: every `/api/*` request fails like a dead server (connection refused). */
  down: boolean;
  /** Extra latency (ms) before each `/api/*` response, e.g. to make a first pull observable. */
  delayMs: number;
  /** Requests served so far, e.g. `POST /api/sync`. */
  calls: string[];
  /**
   * Calls the private app directly (Node side), e.g. to read what reached the server. In the
   * `prod` project the test token is added unless the caller sets an authorization header.
   */
  request(path: string, init?: RequestInit): Promise<Response>;
};

type WorkerFixtures = {
  apiWorker: {
    get(): Promise<{ app: ReturnType<typeof createApp>; handle: DbHandle }>;
    /** Route handlers still running (possibly for a context that has already closed). */
    inflight: Set<Promise<unknown>>;
  };
};
type Fixtures = {
  /** Console errors and uncaught page errors seen during the test. Asserted empty after each test. */
  pageErrors: string[];
  /** Phone and prod projects only (null elsewhere): the test's private API. */
  api: IsolatedApi | null;
};

export const test = base.extend<Fixtures, WorkerFixtures>({
  apiWorker: [
    async ({}, use, workerInfo) => {
      // `prod` = the deployed shape: bearer token required, CORS for the production web origin.
      const config =
        workerInfo.project.name === 'prod'
          ? testConfig({ authMode: 'token', appAccessToken: E2E_ACCESS_TOKEN, corsOrigins: [url(PORTS.prod)] })
          : testConfig();
      type Booted = { app: ReturnType<typeof createApp>; handle: DbHandle };
      const state: { boot: Promise<Booted> | null } = { boot: null };
      const inflight = new Set<Promise<unknown>>();
      await use({
        inflight,
        get: () =>
          (state.boot ??= (async () => {
            const handle = await createDb({});
            await handle.migrate();
            return { app: createApp({ db: handle.db, dbKind: handle.kind, config }), handle };
          })()),
      });
      await Promise.allSettled([...inflight]);
      if (state.boot) await (await state.boot).handle.close();
    },
    { scope: 'worker' },
  ],

  api: [
    async ({ context, apiWorker }, use, testInfo) => {
      if (!ISOLATED_API_PROJECTS.has(testInfo.project.name)) return use(null);
      const { app, handle } = await apiWorker.get();
      // Let the previous test's last requests finish before emptying the server (no leaks).
      await Promise.allSettled([...apiWorker.inflight]);
      await handle.db.execute(sql.raw('TRUNCATE shots, bags, beans, machines RESTART IDENTITY CASCADE'));
      const api: IsolatedApi = {
        down: false,
        delayMs: 0,
        calls: [],
        async attach(ctx) {
          await ctx.route('**/api/**', (route) => {
            const req = route.request();
            const url = new URL(req.url());
            const serveOne = async () => {
              if (api.down) return route.abort('connectionrefused');
              api.calls.push(`${req.method()} ${url.pathname}`);
              if (api.delayMs > 0) await new Promise((r) => setTimeout(r, api.delayMs));
              const body = req.postDataBuffer();
              const res = await app.fetch(
                new Request(`http://beanz.test${url.pathname}${url.search}`, {
                  method: req.method(),
                  headers: req.headers(),
                  body: body && req.method() !== 'GET' && req.method() !== 'HEAD' ? new Uint8Array(body) : undefined,
                }),
              );
              await route.fulfill({
                status: res.status,
                headers: Object.fromEntries(res.headers.entries()),
                body: Buffer.from(await res.arrayBuffer()),
              });
            };
            // A context closed mid-request (test end, ctx2.close()) can't take the response.
            const p = serveOne().catch((e: unknown) => {
              if (!/closed|disposed|already handled/i.test(String(e))) throw e;
            });
            apiWorker.inflight.add(p);
            return p.finally(() => apiWorker.inflight.delete(p));
          });
        },
        request: async (path, init) => {
          const headers = new Headers(init?.headers);
          if (testInfo.project.name === 'prod' && !headers.has('authorization')) headers.set('authorization', `Bearer ${E2E_ACCESS_TOKEN}`);
          return app.fetch(new Request(`http://beanz.test${path}`, { ...init, headers }));
        },
      };
      await api.attach(context);
      await use(api);
    },
    { auto: true },
  ],

  pageErrors: [
    async ({ page }, use, testInfo) => {
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        if (IGNORED_CONSOLE.some((re) => re.test(text))) return;
        errors.push(`console.error: ${text}`);
      });
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      await use(errors);
      if (testInfo.status !== testInfo.expectedStatus) {
        const safe = testInfo.titlePath.slice(1).join(' - ').replace(/[^\w.-]+/g, '_').slice(0, 150);
        await page
          .screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-${safe}.png`, fullPage: true })
          .catch(() => undefined);
      }
      if (!testInfo.annotations.some((a) => a.type === 'allow-console-errors')) {
        expect(errors, 'console errors / page errors during the test').toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };

/** Appends `seed=demo` (Phase 0 fixture data, network sync off) to a path. */
export const demo = (path: string) => `${path}${path.includes('?') ? '&' : '?'}seed=demo`;

/** Fixture ids from apps/web/src/mock/data.ts (loaded by `?seed=demo`). */
export const DEMO = {
  express: '6f1c2a40-0000-4000-8000-000000000001',
  niche: '6f1c2a40-0000-4000-8000-000000000002',
} as const;

/**
 * A private Beanz API over real HTTP for one test: the Node entry's stack (@hono/node-server +
 * createApp) on its own in-memory PGlite and an ephemeral port. `connect(ctx)` sends that
 * context's `/api/*` over the wire to it (Playwright fetches it, then hands the response to the
 * page), so every request really is serialised, sent and parsed by the HTTP server.
 */
export async function startHttpApi() {
  const handle = await createDb({});
  await handle.migrate();
  const app = createApp({ db: handle.db, dbKind: handle.kind, config: testConfig() });
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((r) => (server.listening ? r() : server.once('listening', () => r())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    async connect(ctx: BrowserContext) {
      await ctx.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        try {
          const response = await route.fetch({ url: `${origin}${url.pathname}${url.search}` });
          await route.fulfill({ response });
        } catch (e) {
          if (!/closed|disposed|already handled/i.test(String(e))) throw e;
        }
      });
    },
    get: async <T>(path: string): Promise<T> => (await fetch(`${origin}${path}`)).json() as Promise<T>,
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      await handle.close();
    },
  };
}

/**
 * First run on an empty device: `/` → onboarding → pick a preset (or a custom scale) → no
 * beans → "Start at N" → Brew. Returns the setting the onboarding guess showed.
 */
export async function onboard(
  page: Page,
  opts: { preset?: 'sage-barista-express' | 'custom'; customMin?: string; customMax?: string } = {},
): Promise<string> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  const preset = opts.preset ?? 'sage-barista-express';
  await page.getByTestId(`onboarding-preset-${preset}`).click();
  if (preset === 'custom') {
    if (opts.customMin != null) await page.getByTestId('onboarding-custom-min').fill(opts.customMin);
    if (opts.customMax != null) await page.getByTestId('onboarding-custom-max').fill(opts.customMax);
  }
  await page.getByTestId('onboarding-next').click();
  await page.getByTestId('onboarding-skip-beans').click();
  const guess = (await page.getByTestId('onboarding-guess').innerText()).replace(/^Start at\s*/, '').trim();
  await page.getByTestId('onboarding-finish').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('recommendation')).toBeVisible();
  return guess;
}

/** Fills and saves the Brew shot form (grind left as prefilled unless given). */
export async function logShot(
  page: Page,
  shot: { grind?: number; time?: number; yield?: number; tags?: string[]; rating?: number },
) {
  if (shot.grind != null) await page.getByTestId('shot-grind').fill(String(shot.grind));
  if (shot.time != null) await page.getByTestId('shot-time').fill(String(shot.time));
  if (shot.yield != null) await page.getByTestId('shot-yield').fill(String(shot.yield));
  for (const t of shot.tags ?? []) await page.getByTestId(`chip-${t}`).click();
  if (shot.rating != null) await page.getByTestId(`rating-${shot.rating}`).click();
  // Wait for *this* save's toast. A bare toBeVisible() also matched the previous toast (e.g.
  // "<bean> saved" or the last shot's, shown for 6 s), so callers could race ahead of the shot's
  // IndexedDB write and read a stale sync badge / recommendation (the J4 flake, see
  // docs/TEST_REPORT.md). The toast is keyed by id, so a new toast is a new element: mark the old one.
  await page.evaluate(() => document.querySelector('[data-testid="toast"]')?.setAttribute('data-e2e-old', ''));
  await page.getByTestId('shot-save').click();
  await expect(page.locator('[data-testid="toast"]:not([data-e2e-old])')).toContainText(/Shot saved/);
}

/** Asserts the document is not wider than the viewport (no horizontal scroll). */
export async function expectNoHorizontalOverflow(page: Page) {
  const m = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    offenders: [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > document.documentElement.clientWidth + 1;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ').join('.') : ''}`),
  }));
  expect(m.scroll, `horizontal overflow (${m.scroll}px > ${m.client}px): ${m.offenders.join(', ')}`).toBeLessThanOrEqual(m.client);
}

/**
 * A private Beanz API with its own config (e.g. `VISION_MODE=claude` without a key, a small
 * `SCAN_MAX_BYTES`, an injected vision client): the real Hono app on its own in-memory PGlite.
 * `attach(ctx)` replaces the context's default `/api/*` routing (the `api` fixture) with this app.
 * Call `close()` at the end of the test.
 */
export async function startCustomApi(overrides: Partial<Config>, deps: Pick<AppDeps, 'vision'> = {}) {
  const handle = await createDb({});
  await handle.migrate();
  const app = createApp({ db: handle.db, dbKind: handle.kind, config: testConfig(overrides), ...deps });
  const calls: string[] = [];
  const inflight = new Set<Promise<unknown>>();
  return {
    app,
    calls,
    async attach(ctx: BrowserContext) {
      await ctx.unrouteAll({ behavior: 'ignoreErrors' });
      await ctx.route('**/api/**', (route) => {
        const req = route.request();
        const u = new URL(req.url());
        calls.push(`${req.method()} ${u.pathname}`);
        const body = req.postDataBuffer();
        const p = (async () => {
          const res = await app.fetch(
            new Request(`http://beanz.test${u.pathname}${u.search}`, {
              method: req.method(),
              headers: req.headers(),
              body: body && req.method() !== 'GET' && req.method() !== 'HEAD' ? new Uint8Array(body) : undefined,
            }),
          );
          await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: Buffer.from(await res.arrayBuffer()) });
        })().catch((e: unknown) => {
          if (!/closed|disposed|already handled/i.test(String(e))) throw e;
        });
        inflight.add(p);
        return p.finally(() => inflight.delete(p));
      });
    },
    request: (path: string, init?: RequestInit) => app.fetch(new Request(`http://beanz.test${path}`, init)),
    async close() {
      await Promise.allSettled([...inflight]);
      await handle.close();
    },
  };
}
