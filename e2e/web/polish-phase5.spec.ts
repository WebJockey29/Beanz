import AxeBuilder from '@axe-core/playwright';
import { devices, type Page } from '@playwright/test';
import type { Bag, Bean, Machine, Shot } from '@beanz/shared';
import { recommend } from '../../apps/web/src/data/brew';
import { formatSetting } from '../../apps/web/src/lib/format';
import { expect, logShot, onboard, test, type IsolatedApi } from '../support/fixtures';

/**
 * Phase 5 polish (docs/UX_DESIGN.md §5.5b, §6): scan-later retry with backoff, edit a bean,
 * finish a bag, per-record sync problems, the install hint. Real web app ↔ real Hono API on a
 * private in-memory PGlite (the `api` fixture); only the failure under test is faked.
 */

const FIXTURE = 'e2e/fixtures/bag-synthetic.jpg';
type Entity = 'machines' | 'beans' | 'bags' | 'shots';
const ENTITIES: Entity[] = ['machines', 'beans', 'bags', 'shots'];

/** Everything the server holds for this account (a fresh device's pull). */
async function serverPull(api: IsolatedApi) {
  const res = await api.request('/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cursor: null, changes: { machines: [], beans: [], bags: [], shots: [] } }),
  });
  return ((await res.json()) as { changes: { machines: Machine[]; beans: Bean[]; bags: Bag[]; shots: Shot[] } }).changes;
}

const expectSynced = (page: Page) => expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced', { timeout: 20_000 });

/**
 * Waits until every finite CSS animation/transition on the page has finished (infinite ones such as
 * spinners are ignored). axe computes colour contrast with the current opacity, so auditing a toast
 * during its 200 ms `rise-small` fade-in (opacity 0 → 1) reports a contrast failure that no user ever
 * sees at rest (CI flake, 2026-12-02: "serious color-contrast: .toast__action"; see docs/TEST_REPORT.md).
 */
async function settleAnimations(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** No critical or serious axe violations (WCAG 2.x A/AA) on what is on screen now, once it has settled. */
async function expectAxeClean(page: Page, what: string) {
  await settleAnimations(page);
  const r =await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  const minor = r.violations.filter((v) => !bad.includes(v)).map((v) => `${v.impact} ${v.id}`);
  if (minor.length) console.log(`[axe] ${what}: ${minor.join('; ')}`);
  expect(
    bad.map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`),
    `axe (${what})`,
  ).toEqual([]);
}

/** Brew → Beans → manual bean → back on Brew with that bean. */
async function addManualBean(page: Page, name: string, roast = 'medium') {
  await page.getByTestId('brew-add-beans').click();
  await page.getByTestId('beans-manual').click();
  await page.getByTestId('bean-name').fill(name);
  await page.getByTestId('bean-roast-level').selectOption(roast);
  await page.getByTestId('bean-save').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('brew-change-bean')).toContainText(name);
}

const recSetting = async (page: Page) => (await page.getByTestId('rec-setting').innerText()).trim();

/* ───────────────────────── 1. Scan later: retry with backoff ───────────────────────── */

test.describe('scan later: retry with backoff while the server is down', () => {
  /** Offline → "Save photo, scan later" → 1 photo queued, nothing sent. */
  async function queuePhotoOffline(page: Page) {
    await page.goto('/beans/scan');
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    await page.context().setOffline(true);
    await expect(page.getByTestId('scan-offline')).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('scan-save-later').click();
    await (await chooser).setFiles(FIXTURE);
    await expect(page.getByTestId('scan-queued')).toContainText('1 photo is waiting to be read');
  }

  /** `/api/scan` in one of three states; every attempt is counted. */
  async function scanServer(page: Page) {
    const s = { mode: 'down' as 'down' | '502' | 'up', attempts: 0 };
    await page.route('**/api/scan', async (route) => {
      s.attempts++;
      if (s.mode === 'down') return route.abort('connectionrefused');
      if (s.mode === '502')
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'upstream_error', message: 'The label reader is busy right now. Try again in a minute.' } }),
        });
      return route.fallback(); // → the real (mock-vision) API
    });
    return s;
  }

  /** Jump the page clock and assert how many scan attempts there have been by then. */
  async function jump(page: Page, s: { attempts: number }, ms: number, expected: number) {
    await page.clock.fastForward(ms);
    if (expected === s.attempts) {
      // "No new attempt": give a wrongly-fired timer a moment of real time to show up.
      await page.waitForTimeout(400);
      expect(s.attempts, `attempts after +${ms} ms`).toBe(expected);
    } else {
      await expect.poll(() => s.attempts, { message: `attempts after +${ms} ms`, timeout: 5_000 }).toBe(expected);
    }
  }

  test('server unreachable while online: retries at +30 s, +60 s, +2 min, +4 min, then every 5 min; none while offline; reads the photo once the server is back', async ({ page }) => {
    await page.clock.install();
    const s = await scanServer(page);
    await queuePhotoOffline(page);

    // Offline: no timer at all, however long the phone waits.
    await jump(page, s, 10 * 60_000, 0);

    // Online, server unreachable: tried at once, then on the backoff schedule.
    await page.context().setOffline(false);
    await expect.poll(() => s.attempts).toBe(1);
    await jump(page, s, 29_000, 1);
    await jump(page, s, 2_000, 2); // 30 s
    await jump(page, s, 58_000, 2);
    await jump(page, s, 3_000, 3); // 60 s
    await jump(page, s, 118_000, 3);
    await jump(page, s, 3_000, 4); // 2 min
    await jump(page, s, 238_000, 4);
    await jump(page, s, 3_000, 5); // 4 min
    await jump(page, s, 298_000, 5);
    await jump(page, s, 3_000, 6); // 5 min (cap)
    await jump(page, s, 298_000, 6);
    await jump(page, s, 3_000, 7); // still 5 min
    await expect(page.getByTestId('scan-queued')).toContainText('1 photo is waiting to be read');

    // Offline again: the pending timer is dropped.
    await page.context().setOffline(true);
    await jump(page, s, 20 * 60_000, 7);

    // Back online with the server up: read at once (the `online` event), toast, ready to check.
    s.mode = 'up';
    await page.context().setOffline(false);
    await expect(page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' })).toBeVisible({ timeout: 15_000 });
    expect(s.attempts).toBe(8);
    await expect(page.getByTestId('scan-queued-ready')).toBeVisible();

    // Queue empty → no more timers.
    await jump(page, s, 30 * 60_000, 8);
  });

  test('server down (connection refused) then recovers between retries: the next timed retry reads the photo, no reload needed', async ({ page }) => {
    await page.clock.install();
    const s = await scanServer(page);
    await queuePhotoOffline(page);
    await page.context().setOffline(false);
    await expect.poll(() => s.attempts).toBe(1);
    s.mode = 'up';
    await jump(page, s, 31_000, 2);
    await expect(page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' })).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' }).getByTestId('toast-action').click();
    await expect(page.getByTestId('bean-name')).toHaveValue('Ethiopia Yirgacheffe Konga');
  });

  test('server answers 502 (upstream_error), then recovers: the queued photo is retried on the timer and read', async ({ page }) => {
    test.info().annotations.push({ type: 'allow-console-errors', description: 'the browser logs the scripted 502' });
    await page.clock.install();
    const s = await scanServer(page);
    await queuePhotoOffline(page);
    s.mode = '502';
    await page.context().setOffline(false);
    await expect.poll(() => s.attempts).toBe(1);
    s.mode = 'up';
    await jump(page, s, 31_000, 2);
    await expect(page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' })).toBeVisible({ timeout: 10_000 });
  });
});

/* ───────────────────────── 2. Edit a bean ───────────────────────── */

test.describe('edit a bean', () => {
  test('Beans → pencil → /beans/:id prefilled → change name, roast, origin → saved → on the server; source kept; the recommendation follows', async ({ page, api }) => {
    await onboard(page);
    await addManualBean(page, 'Edit Me Guji', 'light');
    await expectSynced(page);
    const before = await recSetting(page);
    const [bean] = (await serverPull(api!)).beans;
    expect(bean?.name).toBe('Edit Me Guji');

    await page.getByTestId('tab-beans').click();
    // Tapping the row still brews it; the pencil is a separate control.
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).toContainText('Edit Me Guji');
    await page.getByTestId(`bean-edit-${bean!.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/beans/${bean!.id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit bean');
    await expect(page.getByTestId('bean-name')).toHaveValue('Edit Me Guji');
    await expect(page.getByTestId('bean-roast-level')).toHaveValue('light');
    await expect(page.locator('[data-testid^="bean-flag-"]')).toHaveCount(0); // no "Check this" flags when editing
    await expect(page.getByTestId('bean-save')).toHaveText(/Save changes/);
    await expectAxeClean(page, 'Edit bean');

    await page.getByTestId('bean-name').fill('Edited Guji Natural');
    await page.getByTestId('bean-roast-level').selectOption('dark');
    await page.getByTestId('bean-origin').fill('Ethiopia');
    await page.getByTestId('bean-process').selectOption('natural');
    await page.getByTestId('bean-save').click();
    await expect(page).toHaveURL(/\/beans$/);
    await expect(page.getByTestId('toast')).toContainText('Edited Guji Natural saved');
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).toContainText('Edited Guji Natural');

    // Reaches the API: same id, edited fields, `source` untouched, still one bean.
    await expect
      .poll(async () => (await serverPull(api!)).beans.map((b) => [b.id, b.name, b.roastLevel, b.origin, b.process, b.source]), { timeout: 15_000 })
      .toEqual([[bean!.id, 'Edited Guji Natural', 'dark', 'Ethiopia', 'natural', 'manual']]);

    // Brew uses the edited bean: light → dark moves the start coarser.
    await page.getByTestId('tab-brew').click();
    await expect(page.getByTestId('brew-change-bean')).toContainText('Edited Guji Natural');
    expect(Number(await recSetting(page))).toBeGreaterThan(Number(before));

    // Survives a reload (server-side, and IndexedDB).
    await page.goto(`/beans/${bean!.id}`);
    await expect(page.getByTestId('bean-name')).toHaveValue('Edited Guji Natural');
  });

  test('unknown bean id → "This bean isn\'t on this phone" with a way back', async ({ page }) => {
    await onboard(page);
    await page.goto('/beans/00000000-0000-4000-8000-00000000dead');
    await expect(page.getByTestId('bean-edit-missing')).toBeVisible();
    await expectAxeClean(page, 'Edit bean, missing');
    await page.getByTestId('bean-edit-missing').getByRole('link', { name: 'Back to beans' }).click();
    await expect(page).toHaveURL(/\/beans$/);
  });
});

/* ───────────────────────── 3. Finish a bag ───────────────────────── */

test.describe('finish a bag', () => {
  test('finish → next-bag card → "Another bag of the same" → new bag; the recommendation still learns from the finished bag', async ({ page, api }) => {
    await onboard(page);
    await addManualBean(page, 'Finish Me Kenya', 'medium');
    // Three shots that run far too fast at a coarse setting: the past bag teaches "go finer".
    for (const time of [14, 15, 16]) await logShot(page, { grind: 14, time, yield: 36, tags: ['too_fast'] });
    await expectSynced(page);

    await expect(page.getByTestId('brew-next-bag')).toHaveCount(0);
    await page.getByTestId('brew-finish-bag').click();
    const dialog = page.getByTestId('brew-finish-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Finished Finish Me Kenya?');
    await expectAxeClean(page, 'Finish bag dialog');
    // Cancel keeps everything.
    await page.getByTestId('brew-finish-dialog-cancel').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('recommendation')).toBeVisible();

    await page.getByTestId('brew-finish-bag').click();
    await page.getByTestId('brew-finish-dialog-confirm').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Finish Me Kenya marked finished' })).toBeVisible();
    const next = page.getByTestId('brew-next-bag');
    await expect(next).toContainText('Finish Me Kenya is finished');
    await expect(page.getByTestId('recommendation')).toHaveCount(0);
    await expect(page.getByTestId('brew-next-scan')).toBeVisible();
    await expect(page.getByTestId('brew-next-pick')).toBeVisible();
    await expect(page.getByTestId('brew-next-same')).toBeVisible();
    await expectAxeClean(page, 'Brew, next-bag card');

    // The server has the finish.
    await expect.poll(async () => (await serverPull(api!)).bags.map((b) => !!b.finishedAt), { timeout: 15_000 }).toEqual([true]);
    // History keeps the bag, marked finished.
    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="history-bag-"]')).toContainText(/finished/);
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(3);
    await page.getByTestId('tab-brew').click();
    await expect(next).toBeVisible();

    // Another bag of the same.
    await page.getByTestId('brew-next-same').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'New bag of Finish Me Kenya opened' })).toBeVisible();
    await expect(next).toHaveCount(0);
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(page.getByTestId('brew-change-bean')).toContainText('Finish Me Kenya');
    await expect(page.getByTestId('recommendation')).toContainText(/previous bag/);
    await expectSynced(page);

    // Server: two bags of the bean on the machine, the old one finished, the new one open.
    const pulled = await serverPull(api!);
    expect(pulled.bags).toHaveLength(2);
    const [oldBag, newBag] = [pulled.bags.find((b) => b.finishedAt)!, pulled.bags.find((b) => !b.finishedAt)!];
    expect(newBag.beanId).toBe(oldBag.beanId);
    expect(newBag.machineId).toBe(oldBag.machineId);
    expect(pulled.shots.every((s) => s.bagId === oldBag.id)).toBe(true);

    // The card shows exactly what the model says with the finished bag as history, and that differs
    // from a cold start for the same bean (so the finished bag really is used).
    const machine = pulled.machines[0]!;
    const bean = pulled.beans[0]!;
    const withPast = formatSetting(recommend(machine, pulled, newBag, bean).setting, machine.step);
    const cold = formatSetting(recommend(machine, { ...pulled, bags: [newBag], shots: [] }, newBag, bean).setting, machine.step);
    expect(await recSetting(page)).toBe(withPast);
    expect(withPast, 'finished bag changes the start (vs a cold start)').not.toBe(cold);
    expect(Number(withPast)).toBeLessThan(14); // learned: finer than where the shots ran fast

    // A reload keeps the new bag as current.
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    expect(await recSetting(page)).toBe(withPast);
  });

  test('Undo on the "marked finished" toast reopens the bag; Scan / Pick go where they say', async ({ page, api }) => {
    await onboard(page);
    await addManualBean(page, 'Undo Bag Colombia', 'medium');
    await logShot(page, { time: 28, yield: 36, tags: ['great'] });
    await page.getByTestId('brew-finish-bag').click();
    await page.getByTestId('brew-finish-dialog-confirm').click();
    const toast = page.getByTestId('toast').filter({ hasText: 'marked finished' });
    await expect(page.getByTestId('brew-next-bag')).toBeVisible();
    await toast.getByTestId('toast-action').click();
    await expect(page.getByTestId('brew-next-bag')).toHaveCount(0);
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(page.getByTestId('brew-change-bean')).toContainText('Undo Bag Colombia');
    await expectSynced(page);
    await expect.poll(async () => (await serverPull(api!)).bags.map((b) => b.finishedAt ?? null), { timeout: 15_000 }).toEqual([null]);

    await page.getByTestId('brew-finish-bag').click();
    await page.getByTestId('brew-finish-dialog-confirm').click();
    await page.getByTestId('brew-next-scan').click();
    await expect(page).toHaveURL(/\/beans\/scan$/);
    await page.getByTestId('tab-brew').click();
    await page.getByTestId('brew-next-pick').click();
    await expect(page).toHaveURL(/\/beans$/);
  });
});

/* ───────────────────────── 4. Per-record sync problems ───────────────────────── */

/**
 * `/api/sync` through the real private API, except that records in `reject` (by id, or a whole
 * entity) are taken out of the push and come back as non-retryable `validation_error`s, exactly
 * as the server would answer an invalid record (CONTRACTS §4, rule 7).
 */
async function rejectingSync(page: Page, api: IsolatedApi) {
  const reject = { ids: new Set<string>(), entities: new Set<Entity>(), sent: [] as string[] };
  await page.route('**/api/sync', async (route) => {
    const req = route.request();
    const body = req.postDataJSON() as { cursor: string | null; changes: Record<Entity, { id: string }[]> };
    const rejected: { entity: Entity; id: string; code: string; retryable: boolean; message: string }[] = [];
    for (const e of ENTITIES) {
      body.changes[e] = (body.changes[e] ?? []).filter((r) => {
        reject.sent.push(`${e}:${r.id}`);
        if (!reject.ids.has(r.id) && !reject.entities.has(e)) return true;
        rejected.push({ entity: e, id: r.id, code: 'validation_error', retryable: false, message: 'name: Too long for this account (e2e)' });
        return false;
      });
    }
    try {
      const res = await api.request('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json()) as { rejected: unknown[] };
      json.rejected = [...json.rejected, ...rejected];
      await route.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify(json) });
    } catch (e) {
      if (!/closed|disposed|already handled/i.test(String(e))) throw e;
    }
  });
  return reject;
}

test.describe('per-record sync problems', () => {
  test('a refused bean edit shows on its row and in the "1 to fix" sheet → Discard brings back the server copy → a new edit + Try again resends it', async ({ page, api }) => {
    await onboard(page);
    await addManualBean(page, 'Problem Bean', 'medium');
    await expectSynced(page);
    const [bean] = (await serverPull(api!)).beans;
    const reject = await rejectingSync(page, api!);
    reject.ids.add(bean!.id);

    // Edit → the server refuses it.
    await page.goto(`/beans/${bean!.id}`);
    await page.getByTestId('bean-name').fill('Problem Bean EDITED');
    await page.getByTestId('bean-save').click();
    await expect(page).toHaveURL(/\/beans$/);
    const problem = page.getByTestId(`record-problem-${bean!.id}`);
    await expect(problem).toBeVisible({ timeout: 15_000 });
    await expect(problem).toHaveAttribute('data-code', 'validation_error');
    await expect(problem).toContainText("Not saved to your account. The server didn't accept this bean: name: Too long for this account (e2e).");
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).toContainText('Problem Bean EDITED'); // still on the phone
    const badge = page.getByTestId('sync-status');
    await expect(badge).toHaveAttribute('data-flagged', '1');
    await expect(badge).toHaveAttribute('data-phase', 'error');
    await expect(badge).toHaveAccessibleName(/1 change couldn't be saved to your account/);
    await expect(page.getByTestId('sync-flagged')).toHaveCount(0); // the old Brew notice is gone
    await expectAxeClean(page, 'Beans with a record problem');

    // The bean's edit screen shows it too.
    await page.getByTestId(`bean-edit-${bean!.id}`).click();
    await expect(page.getByTestId(`record-problem-${bean!.id}`)).toBeVisible();
    await page.goBack();

    // The badge opens the summary sheet.
    await badge.click();
    const sheet = page.getByTestId('sync-problems');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("1 change wasn't saved to your account");
    await expect(sheet).toContainText('Problem Bean EDITED');
    await expect(sheet.getByTestId(`record-problem-${bean!.id}`)).toBeVisible();
    await expectAxeClean(page, 'Sync problems sheet');
    await page.getByTestId('sync-problems-close').click();
    await expect(sheet).toHaveCount(0);

    // Discard → confirm sheet → the server copy comes back; the problem and the badge clear.
    await page.getByTestId(`record-problem-discard-${bean!.id}`).click();
    const confirm = page.getByTestId('record-problem-discard-dialog');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Discard your change?');
    await expectAxeClean(page, 'Discard change dialog');
    await page.getByTestId('record-problem-discard-dialog-confirm').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Your change was discarded' })).toBeVisible();
    await expect(problem).toHaveCount(0);
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).toContainText('Problem Bean');
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).not.toContainText('EDITED');
    await expect(badge).not.toHaveAttribute('data-flagged', /.*/);
    await expectSynced(page);
    await page.reload();
    await expect(page.getByTestId(`bean-row-${bean!.id}`)).not.toContainText('EDITED');
    expect((await serverPull(api!)).beans.map((b) => b.name)).toEqual(['Problem Bean']);

    // A new edit is refused again → the server is fixed → Try again resends the record.
    await page.goto(`/beans/${bean!.id}`);
    await page.getByTestId('bean-name').fill('Problem Bean v2');
    await page.getByTestId('bean-save').click();
    await expect(problem).toBeVisible({ timeout: 15_000 });
    reject.ids.clear();
    const sentBefore = reject.sent.filter((k) => k === `beans:${bean!.id}`).length;
    await page.getByTestId(`record-problem-retry-${bean!.id}`).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Sending the bean again' })).toBeVisible();
    await expect(problem).toHaveCount(0);
    await expectSynced(page);
    expect(reject.sent.filter((k) => k === `beans:${bean!.id}`).length).toBeGreaterThan(sentBefore);
    expect((await serverPull(api!)).beans.map((b) => b.name)).toEqual(['Problem Bean v2']);
    await expect(badge).not.toHaveAttribute('data-flagged', /.*/);
  });

  test('a refused new shot shows on its History row → Discard removes it (the server never had it) and the recommendation goes back', async ({ page, api, pageErrors }) => {
    // Discard asks the server for its copy: GET /api/shots/:id → 404 (it never had it) is the expected answer.
    test.info().annotations.push({ type: 'allow-console-errors', description: 'expected 404 from GET /api/shots/:id' });
    await onboard(page);
    await addManualBean(page, 'Shot Problem Brazil', 'medium');
    await expectSynced(page);
    const before = await recSetting(page);
    const reject = await rejectingSync(page, api!);
    reject.entities.add('shots');

    await logShot(page, { time: 12, yield: 36, tags: ['too_fast'] });
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-flagged', '1', { timeout: 15_000 });
    expect(await recSetting(page)).not.toBe(before); // the local shot is used meanwhile
    expect((await serverPull(api!)).shots).toHaveLength(0);

    await page.getByTestId('tab-history').click();
    const row = page.locator('[data-testid^="shot-row-"]');
    await expect(row).toHaveCount(1);
    const shotId = (await row.getAttribute('data-testid'))!.replace('shot-row-', '');
    await expect(row.getByTestId(`record-problem-${shotId}`)).toContainText("The server didn't accept this shot");
    await expectAxeClean(page, 'History with a record problem');

    // The sheet describes it as a shot.
    await page.getByTestId('sync-status').click();
    await expect(page.getByTestId('sync-problems')).toContainText(/Shot at grind/);
    await page.getByTestId('sync-problems-close').click();

    await row.getByTestId(`record-problem-discard-${shotId}`).click();
    await page.getByTestId('record-problem-discard-dialog-confirm').click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Your change was discarded' })).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(page.getByTestId('sync-status')).not.toHaveAttribute('data-flagged', /.*/);
    await page.getByTestId('tab-brew').click();
    expect(await recSetting(page)).toBe(before);
    expect(pageErrors.filter((e) => !/status of 404 \(Not Found\)/.test(e))).toEqual([]);
  });

  test('Try again on a refused shot while the server still refuses it → the problem comes back (nothing lost)', async ({ page, api }) => {
    await onboard(page);
    const reject = await rejectingSync(page, api!);
    reject.entities.add('shots');
    await logShot(page, { time: 30, yield: 36 });
    await page.getByTestId('tab-history').click();
    const row = page.locator('[data-testid^="shot-row-"]');
    const shotId = (await row.getAttribute('data-testid'))!.replace('shot-row-', '');
    await expect(row.getByTestId(`record-problem-${shotId}`)).toBeVisible({ timeout: 15_000 });
    await row.getByTestId(`record-problem-retry-${shotId}`).click();
    await expect(page.getByTestId('toast').filter({ hasText: 'Sending the shot again' })).toBeVisible();
    await expect(row.getByTestId(`record-problem-${shotId}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-flagged', '1');
    // Fixed server → Try again → synced.
    reject.entities.clear();
    await row.getByTestId(`record-problem-retry-${shotId}`).click();
    await expect(row.getByTestId(`record-problem-${shotId}`)).toHaveCount(0);
    await expectSynced(page);
    expect((await serverPull(api!)).shots.map((s) => s.id)).toEqual([shotId]);
  });
});

/* ───────────────────────── 5. Install hint ───────────────────────── */

test.describe('install hint (shown once)', () => {
  /** What Chromium fires when the app is installable; `prompt()` is recorded on window. */
  const fireInstallable = (page: Page) =>
    page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt?: () => Promise<void>; userChoice?: Promise<unknown> };
      e.prompt = async () => void ((window as unknown as { __prompted: number }).__prompted = ((window as unknown as { __prompted?: number }).__prompted ?? 0) + 1);
      e.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(e);
    });

  test('Chromium (beforeinstallprompt): Brew shows "Install app" → it opens the browser prompt → gone for good', async ({ page }) => {
    await onboard(page);
    await expect(page.getByTestId('install-hint')).toHaveCount(0); // not installable yet → nothing
    await fireInstallable(page);
    const hint = page.getByTestId('install-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toHaveAttribute('data-platform', 'prompt');
    await expect(hint).toContainText('Keep Beanz on your home screen');
    await expectAxeClean(page, 'Brew with install hint');
    await page.getByTestId('install-hint-install').click();
    await expect(hint).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __prompted?: number }).__prompted)).toBe(1);
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await fireInstallable(page);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
  });

  test('Chromium: "Not now" dismisses it and it never comes back (reload, new tab)', async ({ page, context }) => {
    await onboard(page);
    await fireInstallable(page);
    await expect(page.getByTestId('install-hint')).toBeVisible();
    await page.getByTestId('install-hint-dismiss').click();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await fireInstallable(page);
    await page.waitForTimeout(300);
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    const tab = await context.newPage();
    await tab.goto('/');
    await expect(tab.getByTestId('recommendation')).toBeVisible();
    await fireInstallable(tab);
    await tab.waitForTimeout(300);
    await expect(tab.getByTestId('install-hint')).toHaveCount(0);
  });

  test('iPhone Safari: Share → Add to Home Screen steps; stays through a reload of the same visit, not shown on the next app start; "Got it" hides it', async ({ browser, api }) => {
    const iphone = devices['iPhone 13'];
    const ctx = await browser.newContext({
      ...test.info().project.use,
      userAgent: iphone.userAgent,
      viewport: { width: 375, height: 667 },
      deviceScaleFactor: 1,
    });
    await api!.attach(ctx);
    const page = await ctx.newPage();
    await onboard(page);
    const hint = page.getByTestId('install-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toHaveAttribute('data-platform', 'ios');
    await expect(hint).toContainText('Add to Home Screen');
    await expect(page.getByTestId('install-hint-install')).toHaveCount(0);
    await expect(page.getByTestId('install-hint-dismiss')).toHaveText('Got it');
    await expectAxeClean(page, 'Brew with install hint (iOS)');

    // Same visit (same tab session): still there until dismissed.
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(hint).toBeVisible();

    // Next app start (a new tab = new session) without dismissing: not shown again.
    const next = await ctx.newPage();
    await next.goto('/');
    await expect(next.getByTestId('recommendation')).toBeVisible();
    await next.waitForTimeout(300);
    await expect(next.getByTestId('install-hint')).toHaveCount(0);

    // "Got it" in the first tab hides it there too, for good.
    await page.getByTestId('install-hint-dismiss').click();
    await expect(hint).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(hint).toHaveCount(0);
    await ctx.close();
  });
});
