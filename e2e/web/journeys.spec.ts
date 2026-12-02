import { randomUUID } from 'node:crypto';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, logShot, onboard, startHttpApi, test, type IsolatedApi } from '../support/fixtures';

/**
 * Phase 1 core journeys on the real app: IndexedDB + sync to a private API (support/fixtures:
 * each test gets an empty in-memory server and a fresh browser context), live predictions from
 * @beanz/model v1.1. Numbers in comments are what the model gives for these inputs (checked
 * against `predict()` directly); assertions stick to directions and invariants.
 */

const setting = async (page: Page) => Number((await page.getByTestId('rec-setting').innerText()).trim());

/** Every reason on the card: the first one is always shown, the rest sit behind the toggle. */
async function reasons(page: Page): Promise<string> {
  const toggle = page.getByTestId('rec-why-toggle');
  if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  return page.locator('.rec__why').innerText();
}

/**
 * Waits until the sync badge says everything reached the server: the outbox is empty and no
 * run is in flight. Only meaningful after the write's own UI signal (logShot waits for its fresh
 * toast; addManualBean for Brew showing the bean), because the badge reads "Saved" until then.
 */
const expectSynced = (page: Page) => expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced', { timeout: 15_000 });

type Item = { id: string; name?: string };
const serverItems = async (api: IsolatedApi, path: string) => ((await (await api.request(path)).json()) as { items: Item[] }).items;

/** A second phone on the same (private) server: a fresh context, so an empty IndexedDB. */
async function secondDevice(browser: Browser, api: IsolatedApi): Promise<{ ctx: BrowserContext; page: Page; urls: string[] }> {
  const ctx = await browser.newContext({ ...test.info().project.use });
  await api.attach(ctx);
  const page = await ctx.newPage();
  const urls: string[] = [];
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) urls.push(f.url());
  });
  // Client-side route changes don't fire framenavigated: record history.pushState/replaceState too.
  await page.exposeFunction('__e2eNav', (u: string) => urls.push(u));
  await page.addInitScript(() => {
    for (const k of ['pushState', 'replaceState'] as const) {
      const orig = history[k].bind(history);
      history[k] = (...a: Parameters<History['pushState']>) => {
        orig(...a);
        (window as unknown as { __e2eNav(u: string): void }).__e2eNav(location.href);
      };
    }
  });
  return { ctx, page, urls };
}

async function addManualBean(page: Page, name: string, roast = 'medium') {
  await page.getByTestId('brew-add-beans').click();
  await expect(page).toHaveURL(/\/beans$/);
  await page.getByTestId('beans-manual').click();
  await page.getByTestId('bean-name').fill(name);
  await page.getByTestId('bean-roast-level').selectOption(roast);
  await page.getByTestId('bean-save').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('brew-change-bean')).toContainText(name);
}

test.describe('J1-lite: first run → Barista Express → manual bean → recommendation', () => {
  test('recommendation is a whole number on the 1–16 dial and follows the bean', async ({ page, api }) => {
    const guess = await onboard(page);
    expect(Number(guess)).toBeGreaterThanOrEqual(1);
    expect(Number(guess)).toBeLessThanOrEqual(16);
    await expect(page.getByTestId('brew-add-beans')).toBeVisible();
    expect(await setting(page)).toBe(Number(guess));

    await addManualBean(page, 'J1 Kenya AA', 'light');
    await expect(page.getByTestId('toast')).toContainText('J1 Kenya AA saved');
    const s = await setting(page);
    expect(Number.isInteger(s), `setting ${s} is a whole step`).toBe(true);
    expect(s).toBeGreaterThanOrEqual(1);
    expect(s).toBeLessThanOrEqual(16);
    // Light roast: the prior is finer than (or equal to) the medium-roast first guess.
    expect(s).toBeLessThanOrEqual(Number(guess));
    await expect(page.getByTestId('recommendation')).toContainText('on your Barista Express');
    await expect(page.getByTestId('rec-expected-time')).toHaveText(/about \d+ s expected · \d+% confident/);
    await expect(page.getByTestId('rec-confidence')).toHaveText('First guess');
    await expect(page.getByTestId('shot-grind')).toHaveValue(String(s));
    // Stepper respects the dial: 1 step per click.
    await page.getByTestId('grind-coarser').click();
    await expect(page.getByTestId('shot-grind')).toHaveValue(String(s + 1));

    // The machine and the bean reach the (private) server.
    await expectSynced(page);
    const beans = await (await api!.request('/api/beans')).json();
    expect(JSON.stringify(beans)).toContain('J1 Kenya AA');
  });
});

test.describe('J2: log a fast, sour shot → next recommendation is finer', () => {
  test('too fast + sour moves finer, explains why, and shows up in History', async ({ page }) => {
    await onboard(page);
    await addManualBean(page, 'J2 Brazil');
    const before = await setting(page);
    await logShot(page, { grind: before, time: 19, yield: 36, tags: ['too_fast', 'sour'] });
    await expect(page.getByTestId('toast')).toContainText(`Shot saved at grind ${before}`);

    await expect.poll(() => setting(page)).toBeLessThan(before);
    await expect(page.getByTestId('brew-change-bean')).toContainText('1 shot on this bag');
    const why = await reasons(page);
    expect(why).toMatch(/ran [\d.]+ s fast of the [\d.]+ s target/);
    expect(why).toMatch(/s per step/);
    // The form is re-prefilled with the new recommendation.
    await expect(page.getByTestId('shot-grind')).toHaveValue(String(await setting(page)));

    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
    await expect(page.locator('[data-testid^="history-bag-"]').first()).toContainText('J2 Brazil');
  });

  test('too slow + bitter moves coarser', async ({ page }) => {
    await onboard(page);
    const before = await setting(page);
    await logShot(page, { time: 38, yield: 36, tags: ['too_slow', 'bitter'] });
    await expect.poll(() => setting(page)).toBeGreaterThan(before);
    expect(await reasons(page)).toMatch(/slow/);
  });

  test('a shot logged without a yield still moves the recommendation', async ({ page }) => {
    // Fixed (was bug 1): yield is optional in the form; the model assumes the target yield and
    // counts the shot at half weight.
    await onboard(page);
    const before = await setting(page);
    await expect(page.getByTestId('shot-yield-hint')).toContainText('Yield is optional');
    await logShot(page, { time: 19, tags: ['too_fast'] });
    await expect(page.getByTestId('brew-change-bean')).toContainText('1 shot on this bag');
    await expect.poll(() => setting(page)).toBeLessThan(before);
    await expect(page.getByTestId('rec-confidence')).toHaveText('Go finer');
    expect(await reasons(page)).not.toMatch(/No history yet/);
  });
});

test.describe('suspected issues from the manager screenshot', () => {
  test('(b) 19 s at grind 4 on the Barista Express → 1, and inner-burr advice once the finest still runs fast', async ({ page }) => {
    await onboard(page);
    await addManualBean(page, 'Edge beans');
    await logShot(page, { grind: 4, time: 19, yield: 36, tags: ['too_fast', 'sour'] });
    // Model: 8.5 s fast of 27.5 s at ≈2.4 s/step → exact ≈0.6, snapped to the finest marking 1.
    // That is ≈3.5 steps, inside the ±4-step cap: consistent with the stated sensitivity.
    await expect.poll(() => setting(page)).toBe(1);
    const why1 = await reasons(page);
    expect(why1).toContain('8.5 s fast of the 27.5 s target');
    // With a medium-roast bean the model reads ≈2.3 s/step, so the exact setting lands below 0.5 and
    // the inner-burr hint already shows here (MODEL.md §3.2: only when exact < scaleMin − half a step;
    // without a bean exact ≈0.57 and the hint waits for the next fast shot, as legacy did).
    test.info().annotations.push({ type: 'reasons after shot 1', description: why1.replace(/\s+/g, ' ') });

    // Still fast at the finest setting → the hint to move the inner burr appears.
    await logShot(page, { grind: 1, time: 21, yield: 36, tags: ['too_fast'] });
    await expect.poll(() => setting(page)).toBe(1);
    expect(await reasons(page)).toMatch(/Move the inner burr one step finer/);
  });

  test('(a) after one logged shot the badge no longer says "First guess"', async ({ page }) => {
    // Fixed (was bug 3): the badge comes from predict()'s status (statusWords), not confidence.
    await onboard(page);
    await addManualBean(page, 'Badge beans');
    const badge = page.getByTestId('rec-confidence');
    await expect(badge).toHaveText('First guess');
    await expect(badge).toHaveAttribute('data-status', 'start');
    await logShot(page, { grind: 4, time: 19, yield: 36, tags: ['too_fast', 'sour'] });
    await expect.poll(() => setting(page)).toBe(1);
    await expect(badge).toHaveText('Go finer');
    await expect(badge).toHaveAttribute('data-status', 'fast');
    // Too slow the other way → "Go coarser".
    await logShot(page, { grind: 1, time: 45, yield: 36, tags: ['too_slow', 'bitter'] });
    await expect(badge).toHaveAttribute('data-status', 'slow');
    await expect(badge).toHaveText('Go coarser');
    // The confidence stays as secondary text next to the expected time.
    await expect(page.getByTestId('rec-expected-time')).toHaveText(/\d+% confident/);
  });
});

test.describe('J3: custom stepless 0–40 machine', () => {
  test('recommendations stay on the 0–40 scale and snap to half a marking', async ({ page }) => {
    await onboard(page, { preset: 'custom', customMin: '0', customMax: '40' });
    await expect(page.getByTestId('recommendation')).toContainText('on your My grinder');

    await page.getByTestId('tab-machines').click();
    await page.locator('[data-testid^="machine-edit-"]').first().click();
    await expect(page.getByTestId('machine-scale-min')).toHaveValue('0');
    await expect(page.getByTestId('machine-scale-max')).toHaveValue('40');
    await page.getByTestId('machine-adjust-stepless').click();
    await page.getByTestId('machine-step').fill('1');
    await page.getByTestId('machine-save').click();
    await expect(page).toHaveURL(/\/machines$/);

    await page.getByTestId('tab-brew').click();
    const onScale = (v: number) => {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(40);
      expect(Number.isInteger(v * 2), `${v} is a multiple of 0.5 (stepless snaps to step/2)`).toBe(true);
    };
    const first = await setting(page);
    onScale(first);
    // The medium-roast prior sits around a third of the scale, not at an edge.
    expect(first).toBeGreaterThan(5);
    expect(first).toBeLessThan(25);
    await expect(page.getByTestId('recommendation')).toContainText(/likely [\d.]+–[\d.]+ on your My grinder/);

    // Stepper moves by the machine step (1).
    await page.getByTestId('grind-finer').click();
    await expect(page.getByTestId('shot-grind')).toHaveValue(String(first - 1));
    await page.getByTestId('grind-coarser').click();

    await logShot(page, { grind: first, time: 20, yield: 36, tags: ['too_fast'] });
    await expect.poll(() => setting(page)).toBeLessThan(first);
    onScale(await setting(page));

    await logShot(page, { time: 40, yield: 36, tags: ['too_slow'] });
    const third = await setting(page);
    onScale(third);
  });
});

test.describe('J4: data comes back from the server', () => {
  test('reload keeps everything; a new device (new context, same server) pulls it via sync', async ({ page, api, browser }) => {
    await onboard(page);
    await addManualBean(page, 'J4 Colombia', 'medium_dark');
    await logShot(page, { time: 24, yield: 36, tags: ['great'], rating: 4 });
    await expectSynced(page);
    const rec = await setting(page);

    await page.reload();
    await expect(page.getByTestId('brew-change-bean')).toContainText('J4 Colombia');
    await expect(page.getByTestId('brew-change-bean')).toContainText('1 shot on this bag');
    expect(await setting(page)).toBe(rec);

    // Server side: the records really are there. (The reload cancels nothing here: the shot
    // synced before it, and the badge only read "synced" after the shot's own toast.)
    expect(await serverItems(api!, '/api/shots')).toHaveLength(1);

    // A second phone: empty IndexedDB, same server.
    const project = test.info().project.use;
    const ctx2 = await browser.newContext({ ...project, baseURL: project.baseURL });
    await api!.attach(ctx2);
    const p2 = await ctx2.newPage();
    await p2.goto('/machines');
    await expect(p2.locator('[data-testid^="machine-row-"]')).toHaveCount(1, { timeout: 15_000 });
    await expect(p2.getByTestId('machines-list')).toContainText('Barista Express');
    await p2.goto('/beans');
    await expect(p2.getByTestId('beans-list')).toContainText('J4 Colombia');
    await p2.goto('/history');
    await expect(p2.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
    await p2.goto('/');
    await expect(p2.getByTestId('recommendation')).toBeVisible();
    await expect(p2.getByTestId('brew-change-bean')).toContainText('J4 Colombia');
    expect(Number((await p2.getByTestId('rec-setting').innerText()).trim())).toBe(rec);
    await ctx2.close();
  });

  test('second device: opens "/", waits for the first pull, lands on Brew with the synced machine; no /welcome, no duplicate', async ({ page, api, browser }) => {
    // Fixed (was bug 2). Device A onboards and syncs.
    await onboard(page);
    await expectSynced(page);
    const [machineA] = await serverItems(api!, '/api/machines');
    expect(machineA?.name).toBe('Barista Express');

    // Device B: empty IndexedDB, same server. Slow the server down so the first pull is
    // observable (well inside the app's 6 s first-sync timeout).
    api!.delayMs = 1_500;
    const b = await secondDevice(browser, api!);
    await b.page.goto('/');
    await expect(b.page.getByTestId('brew-checking-account')).toHaveText('Checking your account for a grinder…');
    await expect(b.page.getByTestId('recommendation')).toBeVisible({ timeout: 15_000 });
    await expect(b.page.getByTestId('recommendation')).toContainText('on your Barista Express');
    await expect(b.page).toHaveURL(/\/$/);
    await expect(b.page.getByTestId('brew-checking-account')).toHaveCount(0);
    api!.delayMs = 0;

    // Device B settles; it never showed onboarding, and the server still has exactly A's machine.
    await expectSynced(b.page);
    expect(b.urls.filter((u) => /\/welcome/.test(u)), `B navigated to: ${b.urls.join(' → ')}`).toEqual([]);
    await b.page.getByTestId('tab-machines').click();
    await expect(b.page.locator('[data-testid^="machine-row-"]')).toHaveCount(1);
    const after = await serverItems(api!, '/api/machines');
    expect(after.map((m) => m.id)).toEqual([machineA!.id]);
    await b.ctx.close();
  });

  test('second device: /welcome open when the machine syncs down leaves for Brew and adds no machine', async ({ page, api, browser }) => {
    await onboard(page);
    await expectSynced(page);
    const [machineA] = await serverItems(api!, '/api/machines');

    api!.delayMs = 1_500;
    const b = await secondDevice(browser, api!);
    await b.page.goto('/welcome');
    // Onboarding shows while the first pull is in flight …
    await expect(b.page.getByTestId('onboarding-preset-sage-barista-express')).toBeVisible();
    // … and leaves on its own once A's machine arrives.
    await expect(b.page.getByTestId('toast')).toContainText('Barista Express synced from your account', { timeout: 15_000 });
    await expect(b.page).toHaveURL(/\/$/);
    await expect(b.page.getByTestId('recommendation')).toContainText('on your Barista Express');
    api!.delayMs = 0;
    await expectSynced(b.page);
    expect((await serverItems(api!, '/api/machines')).map((m) => m.id)).toEqual([machineA!.id]);
    await b.ctx.close();
  });

  test('over the real HTTP API: a private server on its own port, data written by one device reaches another', async ({ browser }) => {
    // Not :8787: that server is one shared account (the `api` project writes machines there), so a
    // new device would find other tests' machines and skip onboarding. This test gets its own.
    const http = await startHttpApi();
    try {
      const name = `J4 wire ${randomUUID().slice(0, 8)}`;
      const project = test.info().project.use;
      const c1 = await browser.newContext({ ...project });
      await http.connect(c1);
      const p1 = await c1.newPage();
      await onboard(p1);
      await addManualBean(p1, name);
      await expectSynced(p1);
      await expect.poll(async () => (await http.get<{ items: Item[] }>('/api/beans')).items.map((b) => b.name)).toEqual([name]);
      await c1.close();

      const c2 = await browser.newContext({ ...project });
      await http.connect(c2);
      const p2 = await c2.newPage();
      await p2.goto('/');
      await expect(p2.getByTestId('brew-change-bean')).toContainText(name, { timeout: 15_000 });
      await p2.goto('/beans');
      await expect(p2.getByTestId('beans-list')).toContainText(name);
      await expectSynced(p2);
      expect((await http.get<{ items: Item[] }>('/api/machines')).items).toHaveLength(1);
      await c2.close();
    } finally {
      await http.close();
    }
  });

  test('the Vite dev proxy forwards /api to the shared server on :8787 (read only)', async ({ browser }) => {
    const ctx = await browser.newContext({ ...test.info().project.use });
    const p = await ctx.newPage();
    await p.goto('/');
    const health = await p.evaluate(async () => {
      const r = await fetch('/api/health');
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    });
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ status: 'ok' });
    await ctx.close();
  });
});

test.describe('J7: offline shot → pending → syncs → survives reload', () => {
  test('log offline, see it pending, come back online, it reaches the server', async ({ page, context, api }) => {
    await onboard(page);
    await addManualBean(page, 'J7 Guatemala');
    await expectSynced(page);
    const badge = page.getByTestId('sync-status');

    await context.setOffline(true);
    await expect(badge).toHaveAttribute('data-phase', 'offline');
    await expect(badge).toContainText('Offline');
    const before = await setting(page);
    await logShot(page, { time: 20, yield: 36, tags: ['too_fast', 'sour'] });
    await expect(page.getByTestId('toast')).toContainText('Shot saved on this phone');
    await expect(badge).toContainText(/Offline · \d+ on phone/);
    // Offline predictions still work (model bundled in the app).
    await expect.poll(() => setting(page)).toBeLessThan(before);
    const serverShots = async () => ((await (await api!.request('/api/shots')).json()) as { items: { timeS: number }[] }).items;
    expect(await serverShots()).toHaveLength(0);

    await context.setOffline(false);
    await expectSynced(page);
    await expect(badge).toContainText('Saved');
    await expect.poll(async () => (await serverShots()).map((s) => s.timeS)).toEqual([20]);
    expect(api!.calls.filter((c) => c === 'POST /api/sync').length).toBeGreaterThan(1);

    await page.reload();
    await expect(page.getByTestId('brew-change-bean')).toContainText('1 shot on this bag');
    await expect(badge).toHaveAttribute('data-phase', 'synced');
    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
  });

  test('server down: the shot stays on the phone, the badge shows it, and it syncs when the server is back', async ({ page, api }) => {
    test.info().annotations.push({ type: 'allow-console-errors', description: 'failed /api/sync fetches while the API is down' });
    await onboard(page);
    await expectSynced(page);
    api!.down = true;
    await logShot(page, { time: 26, yield: 36, tags: ['great'] });
    const badge = page.getByTestId('sync-status');
    await expect(badge).toHaveAttribute('data-phase', /pending|error/, { timeout: 10_000 });
    await expect(badge).not.toHaveAttribute('data-phase', 'synced');
    api!.down = false;
    // The scheduler retries with backoff (first retry 5 s); an 'online' event or reload also triggers it.
    // (Right after a reload the badge reads "Saved" for a moment before the outbox count loads,
    // so wait for the server, not the badge.)
    await page.reload();
    await expect
      .poll(async () => ((await (await api!.request('/api/shots')).json()) as { items: unknown[] }).items.length, { timeout: 15_000 })
      .toBe(1);
    await expectSynced(page);
  });
});
