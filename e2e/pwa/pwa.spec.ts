import { demo, expect, test } from '../support/fixtures';

/**
 * PWA checks against the production build (`vite build` + `vite preview` on :4174).
 */

test('serves a valid web app manifest linked from the page', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href, 'manifest <link>').toBeTruthy();
  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/manifest\+json|json/);
  const m = await res.json();
  expect(m).toMatchObject({ name: expect.stringContaining('Beanz'), short_name: 'Beanz', start_url: '/', display: 'standalone' });
  const sizes = (m.icons as { sizes: string; purpose?: string; src: string }[]).map((i) => i.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(m.icons.some((i: { purpose?: string }) => i.purpose?.includes('maskable'))).toBe(true);
  for (const icon of m.icons as { src: string }[]) {
    const r = await request.get(new URL(icon.src, new URL(href!, page.url())).toString());
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()['content-type']).toContain('image/png');
  }
  expect(await page.locator('meta[name="theme-color"]').count()).toBeGreaterThanOrEqual(1);
});

test('registers a service worker that activates and controls the page after reload', async ({ page }) => {
  // Phase 1: an empty device opens onboarding, so load the demo fixtures to reach Brew.
  await page.goto(demo('/'));
  await expect(page.getByTestId('recommendation')).toBeVisible();
  const scope = await page.evaluate(async () => {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
    ]);
    return reg ? reg.scope : null;
  });
  expect(scope, 'service worker registration').toBe(new URL('/', page.url()).toString());
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 10_000 }).toBe(true);
});

test('app shell loads offline from the service worker cache', async ({ page, context }) => {
  await page.goto(demo('/'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 10_000 }).toBe(true);
  await context.setOffline(true);
  await page.goto('/history');
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'offline');
  // Offline from the cache, the local data is still there (IndexedDB).
  await expect(page.locator('[data-testid^="shot-row-"]').first()).toBeVisible();
  await context.setOffline(false);
});

test('production build: no console errors on each tab', async ({ page }) => {
  for (const p of ['/', '/beans', '/machines', '/history', '/welcome']) {
    await page.goto(p);
    await expect(page.locator('h1').first()).toBeVisible();
  }
});
