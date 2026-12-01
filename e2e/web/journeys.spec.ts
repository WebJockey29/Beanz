import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, logShot, onboard, test } from '../support/fixtures';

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

/** Waits until the sync badge says everything reached the server. */
const expectSynced = (page: Page) => expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced', { timeout: 15_000 });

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
    // KNOWN BUG (owner: prediction-model, with frontend-ux): yield is optional in the shot form,
    // but predict() drops any shot whose yieldG is null (normalisedShotTime → null), so a 19 s
    // "too fast" shot logged with time only leaves the card at the first guess ("No history
    // yet…", status start). Expected: assume the target yield (or require yield in the form).
    test.fail();
    await onboard(page);
    const before = await setting(page);
    await logShot(page, { time: 19, tags: ['too_fast'] });
    await expect(page.getByTestId('brew-change-bean')).toContainText('1 shot on this bag');
    await expect.poll(() => setting(page), { timeout: 3_000 }).toBeLessThan(before);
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
    // KNOWN BUG (owner: frontend-ux): the badge is confidenceWords(prediction.confidence) only
    // (apps/web/src/lib/format.ts: < 0.4 → "First guess"). After the screenshot's shot (19 s at 4)
    // predict() returns status "fast", shotsUsed 1 but confidence ≈0.37, so the card still reads
    // "First guess". The model output is right; the label should use status/shotsUsed
    // (e.g. "Adjusting" / "Dialling in") once a shot exists.
    test.fail();
    await onboard(page);
    await addManualBean(page, 'Badge beans');
    await logShot(page, { grind: 4, time: 19, yield: 36, tags: ['too_fast', 'sour'] });
    await expect.poll(() => setting(page)).toBe(1);
    await expect(page.getByTestId('rec-confidence')).not.toHaveText('First guess', { timeout: 2_000 });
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

    // Server side: the records really are there.
    const shots = (await (await api!.request('/api/shots')).json()) as { items: unknown[] };
    expect(shots.items).toHaveLength(1);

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

  test('a new device that opens "/" first ends up on Brew once sync has pulled the data', async ({ page, api, browser }) => {
    await onboard(page);
    await expectSynced(page);
    const project = test.info().project.use;
    const ctx2 = await browser.newContext({ ...project });
    await api!.attach(ctx2);
    const p2 = await ctx2.newPage();
    // KNOWN BUG (owner: frontend-ux): BrewScreen redirects an empty store to /welcome on the first
    // render (before the first sync pull), and onboarding never leaves once the machine arrives,
    // so a second phone is asked "Which grinder do you use?" again (Continue would add a duplicate
    // machine). Expected: wait for the first pull (or leave /welcome when a machine syncs down).
    test.fail();
    await p2.goto('/');
    // On an empty store the first render has no machine. Once the first pull lands, the person
    // should see Brew for their synced machine, not be asked to set it up again.
    await expect(p2.getByTestId('recommendation')).toBeVisible({ timeout: 15_000 });
    await expect(p2).toHaveURL(/\/$/);
    await ctx2.close();
  });

  test('over the real HTTP API (Vite proxy → :8787) with unique data', async ({ browser }) => {
    // Unrouted contexts: this is the shared server from playwright.config.ts, so assert on a
    // unique bean name only (other tests write there too).
    const name = `J4 wire ${randomUUID().slice(0, 8)}`;
    const project = test.info().project.use;
    const c1 = await browser.newContext({ ...project });
    const p1 = await c1.newPage();
    await onboard(p1);
    await addManualBean(p1, name);
    await expectSynced(p1);
    await c1.close();

    const c2 = await browser.newContext({ ...project });
    const p2 = await c2.newPage();
    await p2.goto('/beans');
    await expect(p2.getByTestId('beans-list')).toContainText(name, { timeout: 15_000 });
    await c2.close();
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
