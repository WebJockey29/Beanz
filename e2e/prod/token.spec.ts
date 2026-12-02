import type { Page, Request } from '@playwright/test';
import { E2E_ACCESS_TOKEN, PORTS, expect, logShot, onboard, test, type IsolatedApi } from '../support/fixtures';
import { url } from '../support/constants';

/**
 * Phase 2: the production web build (`vite build` with VITE_API_URL=http://localhost:8789, lazy
 * routes, no dev proxy) against the API in AUTH_MODE=token (docs/CONTRACTS.md §5, UX_DESIGN §5.5).
 *
 * Each test gets a private token-mode API (support/fixtures: the real Hono app on an in-memory
 * PGlite; the browser's requests to http://localhost:8789/api/* are routed into it). The last
 * test talks to the real token-mode HTTP server on :8789 without any routing, so CORS preflights
 * and the 401 → CORS headers path are the browser's own.
 */

const API_ORIGIN = url(PORTS.apiToken);
const TOKEN_KEY = 'beanz.accessToken';
const WRONG = 'not-the-right-code-0000000000000000000000';

const storedToken = (page: Page) => page.evaluate((k) => localStorage.getItem(k), TOKEN_KEY);
const setting = async (page: Page) => Number((await page.getByTestId('rec-setting').innerText()).trim());
const badge = (page: Page) => page.getByTestId('sync-status');
const expectSynced = (page: Page) => expect(badge(page)).toHaveAttribute('data-phase', 'synced', { timeout: 15_000 });
type Item = { id: string; name?: string; timeS?: number; machineId?: string };
const serverItems = async (api: IsolatedApi, path: string) => ((await (await api.request(path)).json()) as { items: Item[] }).items;

/** Records every API request the page makes (URL + whether it carried the bearer token). */
function recordApi(page: Page) {
  const seen: { url: string; auth: string | undefined }[] = [];
  page.on('request', (r: Request) => {
    if (r.url().includes('/api/')) seen.push({ url: r.url(), auth: r.headers()['authorization'] });
  });
  return seen;
}

/** Onboarding steps on the current page (no navigation: a reload would re-open the sheet). */
async function onboardHere(page: Page) {
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByTestId('onboarding-preset-sage-barista-express').click();
  await page.getByTestId('onboarding-next').click();
  await page.getByTestId('onboarding-skip-beans').click();
  await page.getByTestId('onboarding-finish').click();
  await expect(page).toHaveURL(new RegExp(`${url(PORTS.prod)}/$`));
  await expect(page.getByTestId('recommendation')).toBeVisible();
}

async function addManualBean(page: Page, name: string) {
  await page.getByTestId('brew-add-beans').click();
  await expect(page).toHaveURL(/\/beans$/);
  await page.getByTestId('beans-manual').click();
  await page.getByTestId('bean-name').fill(name);
  await page.getByTestId('bean-save').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('brew-change-bean')).toContainText(name);
}

test.describe('prod build + AUTH_MODE=token', () => {
  test('#token= link saves the code, strips the hash, and J1-lite syncs to the absolute API URL with the bearer token', async ({ page, api }) => {
    const seen = recordApi(page);
    await page.goto(`/#token=${E2E_ACCESS_TOKEN}`);
    await expect(page).toHaveURL(/\/welcome$/);
    expect(new URL(page.url()).hash).toBe('');
    expect(await storedToken(page)).toBe(E2E_ACCESS_TOKEN);
    await expect(page.getByTestId('access-sheet')).toHaveCount(0);
    // The one-time link leaves no history entry carrying the token (replaceState, not push):
    // stepping back lands on the stripped URL or the tab's initial about:blank, never `#token=`.
    await page.goBack();
    expect(page.url()).not.toContain('token=');
    await page.goto('/');

    await onboardHere(page);
    await addManualBean(page, 'Prod Kenya');
    const s = await setting(page);
    expect(s).toBeGreaterThanOrEqual(1);
    expect(s).toBeLessThanOrEqual(16);
    await expectSynced(page);
    expect((await serverItems(api!, '/api/machines')).map((m) => m.name)).toEqual(['Barista Express']);
    expect((await serverItems(api!, '/api/beans')).map((b) => b.name)).toEqual(['Prod Kenya']);

    // Every call went to VITE_API_URL (cross-origin, no same-origin /api) and carried the token.
    expect(seen.length).toBeGreaterThan(0);
    for (const r of seen) {
      expect(r.url.startsWith(`${API_ORIGIN}/api/`), r.url).toBe(true);
      if (!r.url.endsWith('/api/health')) expect(r.auth, r.url).toBe(`Bearer ${E2E_ACCESS_TOKEN}`);
    }
    await expect(page.getByTestId('access-sheet')).toHaveCount(0);
  });

  test('no code: locked badge + sheet; a wrong code errors and saves nothing; the right code drains the outbox kept while locked', async ({ page, api }) => {
    await page.goto('/');
    // Fresh device, no code: the first sync gets 401 and the sheet opens over onboarding.
    const sheet = page.getByTestId('access-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Enter your access code');
    await page.getByTestId('access-cancel').click();
    await expect(sheet).toHaveCount(0);

    // Local use keeps working while locked (J2: a fast, sour shot moves the next one finer).
    await onboardHere(page);
    await expect(badge(page)).toHaveAttribute('data-phase', 'locked');
    await expect(badge(page)).toContainText('Enter code');
    const before = await setting(page);
    await logShot(page, { grind: before, time: 19, yield: 36, tags: ['too_fast', 'sour'] });
    await expect.poll(() => setting(page)).toBeLessThan(before);
    await expect(badge(page)).toHaveAttribute('data-phase', 'locked');
    // Nothing reached the server: the outbox is kept.
    expect(await serverItems(api!, '/api/machines')).toHaveLength(0);
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);
    const syncsWhileLocked = api!.calls.filter((c) => c === 'POST /api/sync').length;

    // The locked badge opens the sheet. A wrong code: error, nothing saved, sheet stays.
    await badge(page).click();
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(/changes? stays? safely on this phone/);
    await page.getByTestId('access-input').fill(WRONG);
    await page.getByTestId('access-save').click();
    await expect(page.getByTestId('access-error')).toHaveAttribute('data-reason', 'invalid');
    await expect(page.getByTestId('access-error')).toContainText("That code doesn't match");
    await expect(sheet).toBeVisible();
    expect(await storedToken(page)).toBeNull();
    await expect(badge(page)).toHaveAttribute('data-phase', 'locked');
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);
    // The wrong code was only checked; the sync loop stayed paused (no backoff retries on 401).
    expect(api!.calls.filter((c) => c === 'POST /api/sync').length).toBe(syncsWhileLocked);

    // The right code (pasted as the whole setup link, with spaces): saved, sheet closes, outbox drains.
    await page.getByTestId('access-input').fill(`  https://beanz.pages.dev/#token=${E2E_ACCESS_TOKEN} `);
    await page.getByTestId('access-save').click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('toast')).toContainText('Access code saved');
    expect(await storedToken(page)).toBe(E2E_ACCESS_TOKEN);
    await expectSynced(page);
    const [machine] = await serverItems(api!, '/api/machines');
    expect(machine?.name).toBe('Barista Express');
    const shots = await serverItems(api!, '/api/shots');
    expect(shots.map((s) => s.timeS)).toEqual([19]);
    expect(shots[0]!.machineId).toBe(machine!.id);

    // Survives a reload: no sheet, still synced, the shot is in History.
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expectSynced(page);
    await expect(sheet).toHaveCount(0);
    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
  });

  test('J7 offline with a token: log offline, pending, back online, it syncs and survives a reload', async ({ page, context, api }) => {
    await page.goto(`/#token=${E2E_ACCESS_TOKEN}`);
    await onboardHere(page);
    await expectSynced(page);

    await context.setOffline(true);
    await expect(badge(page)).toHaveAttribute('data-phase', 'offline');
    const before = await setting(page);
    await logShot(page, { time: 20, yield: 36, tags: ['too_fast'] });
    await expect(page.getByTestId('toast')).toContainText('Shot saved on this phone');
    await expect(badge(page)).toContainText(/Offline · \d+ on phone/);
    await expect.poll(() => setting(page)).toBeLessThan(before);
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);

    await context.setOffline(false);
    await expectSynced(page);
    await expect.poll(async () => (await serverItems(api!, '/api/shots')).map((s) => s.timeS)).toEqual([20]);
    await page.reload();
    await expect(page.getByTestId('brew-change-bean').or(page.getByTestId('brew-add-beans'))).toBeVisible();
    await expectSynced(page);
    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
    await expect(page.getByTestId('access-sheet')).toHaveCount(0);
  });

  test('Settings → This device: change (wrong code keeps the old one), forget, then the next sync asks again', async ({ page, api }) => {
    await page.goto(`/#token=${E2E_ACCESS_TOKEN}`);
    await onboardHere(page);
    await expectSynced(page);

    await page.getByTestId('tab-machines').click();
    const status = page.getByTestId('settings-access-status');
    await expect(status).toHaveAttribute('data-state', 'saved');
    await expect(status).toContainText('Saved on this phone');
    await expect(page.getByTestId('settings-access-change')).toHaveText('Change code');

    // Change code: a wrong replacement is refused and the saved code stays.
    await page.getByTestId('settings-access-change').click();
    const sheet = page.getByTestId('access-sheet');
    await expect(sheet).toContainText('Change access code');
    await page.getByTestId('access-input').fill(WRONG);
    await page.getByTestId('access-save').click();
    await expect(page.getByTestId('access-error')).toHaveAttribute('data-reason', 'invalid');
    expect(await storedToken(page)).toBe(E2E_ACCESS_TOKEN);
    // Re-entering the valid code is accepted.
    await page.getByTestId('access-input').fill(E2E_ACCESS_TOKEN);
    await page.getByTestId('access-save').click();
    await expect(sheet).toHaveCount(0);
    await expect(status).toHaveAttribute('data-state', 'saved');

    // Forget: confirm sheet, then no code.
    await page.getByTestId('settings-access-forget').click();
    await expect(page.getByTestId('settings-access-forget-dialog')).toContainText('Forget the access code?');
    await page.getByTestId('settings-access-forget-dialog-confirm').click();
    await expect(page.getByTestId('toast')).toContainText('Access code forgotten');
    await expect(status).toHaveAttribute('data-state', 'none');
    await expect(page.getByTestId('settings-access-change')).toHaveText('Enter code');
    await expect(page.getByTestId('settings-access-forget')).toHaveCount(0);
    expect(await storedToken(page)).toBeNull();

    // The next write's sync gets 401: locked badge, sheet, Settings says "Code needed".
    await page.getByTestId('tab-brew').click();
    await logShot(page, { time: 27, yield: 36, tags: ['great'] });
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('access-cancel').click();
    await expect(badge(page)).toHaveAttribute('data-phase', 'locked');
    await page.getByTestId('tab-machines').click();
    await expect(status).toHaveAttribute('data-state', 'required');
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);

    // Enter it again from Settings: the queued shot syncs.
    await page.getByTestId('settings-access-change').click();
    await page.getByTestId('access-input').fill(E2E_ACCESS_TOKEN);
    await page.getByTestId('access-save').click();
    await expect(sheet).toHaveCount(0);
    await expect(status).toHaveAttribute('data-state', 'saved');
    await expect.poll(async () => (await serverItems(api!, '/api/shots')).map((s) => s.timeS)).toEqual([27]);
    await expectSynced(page);
  });

  test('over the real wire: token-mode HTTP server on :8789, browser CORS preflight + 401 readable cross-origin', async ({ browser }) => {
    // No routing in this context: requests really go to the `api-token` web server (shared, so
    // this test tolerates machines left by earlier repeats: onboarding only if the account is empty).
    const ctx = await browser.newContext({ ...test.info().project.use });
    const page = await ctx.newPage();
    try {
      await page.goto('/');
      // Without a code: the 401 is readable cross-origin (CORS headers on errors) → sheet.
      await expect(page.getByTestId('access-sheet')).toBeVisible();
      const probe = await page.evaluate(async (origin) => {
        const anon = await fetch(`${origin}/api/machines`);
        return { status: anon.status, body: (await anon.json()) as { error?: { code?: string } }, www: anon.headers.get('www-authenticate') };
      }, API_ORIGIN);
      expect(probe.status).toBe(401);
      expect(probe.body.error?.code).toBe('unauthorized');

      await page.getByTestId('access-input').fill(E2E_ACCESS_TOKEN);
      await page.getByTestId('access-save').click();
      await expect(page.getByTestId('access-sheet')).toHaveCount(0);
      await expect(page.getByTestId('toast')).toContainText('Access code saved');

      // Onboard if this shared account is still empty; otherwise the first pull brings the machine
      // and onboarding leaves for Brew on its own (asked of the server, not raced in the UI).
      const existing = await fetch(`${API_ORIGIN}/api/machines`, { headers: { authorization: `Bearer ${E2E_ACCESS_TOKEN}` } });
      const known = ((await existing.json()) as { items: unknown[] }).items.length;
      const rec = page.getByTestId('recommendation');
      if (known === 0) await onboardHere(page);
      await expect(rec).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(new RegExp(`${url(PORTS.prod)}/$`));
      await logShot(page, { time: 25, yield: 36, tags: ['great'] });
      await expectSynced(page);

      // Authorized cross-origin call with a preflight (Authorization header) from the page itself.
      const authed = await page.evaluate(
        async ({ origin, token }) => {
          const r = await fetch(`${origin}/api/shots`, { headers: { authorization: `Bearer ${token}` } });
          return { status: r.status, n: ((await r.json()) as { items: unknown[] }).items.length };
        },
        { origin: API_ORIGIN, token: E2E_ACCESS_TOKEN },
      );
      expect(authed.status).toBe(200);
      expect(authed.n).toBeGreaterThan(0);
    } finally {
      await ctx.close();
    }
  });
});
