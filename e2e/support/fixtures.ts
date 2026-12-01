import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import { sql } from 'drizzle-orm';
import { createApp } from '../../apps/api/src/app';
import { testConfig } from '../../apps/api/src/config';
import { createDb, type DbHandle } from '../../apps/api/src/db/client';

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
];

/**
 * A private Beanz API for one test: the real Hono app (apps/api/src/app.ts) on its own
 * in-memory PGlite, reached by routing the browser context's `/api/*` requests into
 * `app.fetch`. One app per worker (PGlite boot ≈ 1.5 s), emptied before every test, so each
 * test starts with an empty server and a fresh browser context (= empty IndexedDB).
 *
 * The shared HTTP server on :8787 (playwright.config.ts) is still used by the `api` project
 * and by the one J4 test that goes over the real wire with unique data.
 */
export type IsolatedApi = {
  /** Route this context's `/api/*` to the private app (done for the default context already). */
  attach(context: BrowserContext): Promise<void>;
  /** `true`: every `/api/*` request fails like a dead server (connection refused). */
  down: boolean;
  /** Requests served so far, e.g. `POST /api/sync`. */
  calls: string[];
  /** Calls the private app directly (Node side), e.g. to read what reached the server. */
  request(path: string, init?: RequestInit): Promise<Response>;
};

type WorkerFixtures = { apiWorker: { get(): Promise<{ app: ReturnType<typeof createApp>; handle: DbHandle }> } };
type Fixtures = {
  /** Console errors and uncaught page errors seen during the test. Asserted empty after each test. */
  pageErrors: string[];
  /** Phone project only (null elsewhere): the test's private API. */
  api: IsolatedApi | null;
};

export const test = base.extend<Fixtures, WorkerFixtures>({
  apiWorker: [
    async ({}, use) => {
      type Booted = { app: ReturnType<typeof createApp>; handle: DbHandle };
      const state: { boot: Promise<Booted> | null } = { boot: null };
      await use({
        get: () =>
          (state.boot ??= (async () => {
            const handle = await createDb({});
            await handle.migrate();
            return { app: createApp({ db: handle.db, dbKind: handle.kind, config: testConfig() }), handle };
          })()),
      });
      if (state.boot) await (await state.boot).handle.close();
    },
    { scope: 'worker' },
  ],

  api: [
    async ({ context, apiWorker }, use, testInfo) => {
      if (testInfo.project.name !== 'phone') return use(null);
      const { app, handle } = await apiWorker.get();
      await handle.db.execute(sql.raw('TRUNCATE shots, bags, beans, machines RESTART IDENTITY CASCADE'));
      const api: IsolatedApi = {
        down: false,
        calls: [],
        async attach(ctx) {
          await ctx.route('**/api/**', async (route) => {
            const req = route.request();
            const url = new URL(req.url());
            if (api.down) return route.abort('connectionrefused');
            api.calls.push(`${req.method()} ${url.pathname}`);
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
          });
        },
        request: async (path, init) => app.fetch(new Request(`http://beanz.test${path}`, init)),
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
  await page.getByTestId('shot-save').click();
  await expect(page.getByTestId('toast')).toBeVisible();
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
