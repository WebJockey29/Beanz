import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, logShot, onboard, test, type IsolatedApi } from '../support/fixtures';

/**
 * Phase 2 sync journeys (docs/CONTRACTS.md §4): the duplicate preset-machine merge and
 * "deletes win" across two real browser devices sharing one private API.
 */

type Item = { id: string; name?: string; machineId?: string; timeS?: number; rating?: number | null; deletedAt?: string | null; mergedIntoId?: string | null };
const serverItems = async (api: IsolatedApi, path: string) => ((await (await api.request(path)).json()) as { items: Item[] }).items;
/** Everything the server holds for this account, tombstones included (a fresh device's pull). */
async function serverPull(api: IsolatedApi) {
  const res = await api.request('/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cursor: null, changes: { machines: [], beans: [], bags: [], shots: [] } }),
  });
  return ((await res.json()) as { changes: Record<'machines' | 'beans' | 'bags' | 'shots', Item[]> }).changes;
}
const expectSynced = (page: Page) => expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced', { timeout: 20_000 });

/**
 * Another phone on the same private API. `cutOff = true` makes its `/api/*` fail like an
 * unreachable server (connection refused) without touching the other device.
 */
async function device(browser: Browser, api: IsolatedApi) {
  const ctx: BrowserContext = await browser.newContext({ ...test.info().project.use });
  await api.attach(ctx);
  const state = { cutOff: false };
  // Registered after attach(), so it runs first; fallback() hands the request to the private API.
  await ctx.route('**/api/**', (route) => (state.cutOff ? route.abort('connectionrefused') : route.fallback()));
  const page = await ctx.newPage();
  return { ctx, page, state };
}

/** Writes straight into the device's IndexedDB like the app's repo does: the full record + an outbox entry. */
async function localWrite(page: Page, entity: 'shots', id: string, patch: Record<string, unknown>) {
  await page.evaluate(
    async ({ entity, id, patch }) => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('beanz');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tx = db.transaction([entity, 'outbox'], 'readwrite');
      const store = tx.objectStore(entity);
      const outbox = tx.objectStore('outbox');
      const rec = await new Promise<Record<string, unknown>>((res) => {
        const g = store.get(id);
        g.onsuccess = () => res(g.result as Record<string, unknown>);
      });
      store.put({ ...rec, ...patch });
      const key = `${entity}:${id}`;
      const prev = await new Promise<{ version: number; queuedAt: number } | undefined>((res) => {
        const g = outbox.get(key);
        g.onsuccess = () => res(g.result as never);
      });
      outbox.put({ key, entity, id, version: (prev?.version ?? 0) + 1, queuedAt: prev?.queuedAt ?? Date.now() });
      await new Promise<void>((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    { entity, id, patch },
  );
}

test.describe('duplicate preset machine merge (offline first launch)', () => {
  test('B onboards while the API is unreachable, logs a shot, reconnects: one live machine, B’s shot on it, one machine in B’s UI', async ({ page, api, browser }) => {
    test.info().annotations.push({ type: 'allow-console-errors', description: 'device B is cut off from /api on purpose' });
    // Device A onboards and syncs.
    await onboard(page);
    await expectSynced(page);
    const [machineA] = await serverItems(api!, '/api/machines');
    expect(machineA?.name).toBe('Barista Express');

    // Device B: first launch with the API unreachable → onboarding creates its own Barista Express.
    const b = await device(browser, api!);
    b.state.cutOff = true;
    await onboard(b.page);
    await logShot(b.page, { time: 21, yield: 36, tags: ['too_fast'] });
    await expect(b.page.getByTestId('sync-status')).not.toHaveAttribute('data-phase', 'synced');
    const localMachines = await b.page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res) => {
        const r = indexedDB.open('beanz');
        r.onsuccess = () => res(r.result);
      });
      const all = await new Promise<{ id: string; presetId?: string | null }[]>((res) => {
        const g = db.transaction('machines').objectStore('machines').getAll();
        g.onsuccess = () => res(g.result as never);
      });
      db.close();
      return all;
    });
    expect(localMachines).toHaveLength(1);
    const machineB = localMachines[0]!;
    expect(machineB.id).not.toBe(machineA!.id);
    expect(machineB.presetId, 'onboarding keeps presetId (needed for the merge)').toBe('sage-barista-express');

    // Reconnect. (A reload re-runs the first sync at once instead of waiting for the backoff.)
    b.state.cutOff = false;
    await b.page.reload();
    await expectSynced(b.page);

    // Server: one live machine (A's); B's machine is a tombstone merged into it; B's shot is on A's machine.
    expect((await serverItems(api!, '/api/machines')).map((m) => m.id)).toEqual([machineA!.id]);
    const pulled = await serverPull(api!);
    const merged = pulled.machines.find((m) => m.id === machineB.id);
    expect(merged?.deletedAt).toBeTruthy();
    expect(merged?.mergedIntoId).toBe(machineA!.id);
    const shots = await serverItems(api!, '/api/shots');
    expect(shots.map((s) => [s.timeS, s.machineId])).toEqual([[21, machineA!.id]]);
    for (const bag of await serverItems(api!, '/api/bags')) expect(bag.machineId).toBe(machineA!.id);

    // B's UI: one machine (in use), the shot in History, Brew on the surviving machine.
    await b.page.getByTestId('tab-machines').click();
    await expect(b.page.locator('[data-testid^="machine-row-"]')).toHaveCount(1);
    await expect(b.page.getByTestId(`machine-row-${machineA!.id}`)).toBeVisible();
    await b.page.getByTestId('tab-history').click();
    await expect(b.page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
    await b.page.getByTestId('tab-brew').click();
    await expect(b.page.getByTestId('recommendation')).toContainText('on your Barista Express');

    // A pulls B's shot onto its (the same) machine.
    await page.reload();
    await expectSynced(page);
    await page.getByTestId('tab-history').click();
    await expect(page.locator('[data-testid^="shot-row-"]')).toHaveCount(1);
    await b.ctx.close();
  });

  test('a device that has synced before and deliberately adds a second Barista Express keeps both', async ({ page, api }) => {
    await onboard(page);
    await expectSynced(page);
    const [first] = await serverItems(api!, '/api/machines');

    await page.getByTestId('tab-machines').click();
    await page.getByTestId('machines-add').click();
    await page.getByTestId('machine-preset').selectOption('sage-barista-express');
    // Same preset, same fields as the onboarding machine: only the cursor tells the server it's deliberate.
    await expect(page.getByTestId('machine-name')).toHaveValue('Barista Express');
    await page.getByTestId('machine-save').click();
    await expect(page).toHaveURL(/\/machines$/);
    await expect(page.locator('[data-testid^="machine-row-"]')).toHaveCount(2);
    await expectSynced(page);

    const live = await serverItems(api!, '/api/machines');
    expect(live).toHaveLength(2);
    expect(live.map((m) => m.id)).toContain(first!.id);
    expect((await serverPull(api!)).machines.filter((m) => m.mergedIntoId)).toEqual([]);
    await page.reload();
    await page.getByTestId('tab-machines').click();
    await expect(page.locator('[data-testid^="machine-row-"]')).toHaveCount(2);
  });
});

test.describe('deletes win across devices', () => {
  /** A logs one shot and both devices hold it. Returns B and the shot id. */
  async function twoDevicesWithOneShot(page: Page, api: IsolatedApi, browser: Browser) {
    await onboard(page);
    await logShot(page, { time: 24, yield: 36, tags: ['great'], rating: 3 });
    await expectSynced(page);
    const [shot] = await serverItems(api, '/api/shots');
    const b = await device(browser, api);
    await b.page.goto('/history');
    await expect(b.page.getByTestId(`shot-row-${shot!.id}`)).toBeVisible({ timeout: 15_000 });
    await expectSynced(b.page);
    return { b, shotId: shot!.id };
  }

  /**
   * Device A deletes the shot. The web app has no delete-shot control yet (UX_DESIGN §5.6 lists
   * none), so this is the app's own local delete: a tombstone written to IndexedDB + an outbox
   * entry (repo.deleteRecord), pushed by A's sync engine after a reload.
   */
  async function deleteOnA(page: Page, shotId: string) {
    await localWrite(page, 'shots', shotId, { deletedAt: new Date().toISOString() });
    await page.reload();
    await expectSynced(page);
    await page.getByTestId('tab-history').click();
    await expect(page.getByTestId(`shot-row-${shotId}`)).toHaveCount(0);
  }

  test('A deletes a shot; B, after its next sync, no longer shows it', async ({ page, api, browser }) => {
    const { b, shotId } = await twoDevicesWithOneShot(page, api!, browser);
    await deleteOnA(page, shotId);
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);
    expect((await serverPull(api!)).shots.find((s) => s.id === shotId)?.deletedAt).toBeTruthy();

    await b.page.reload();
    await expectSynced(b.page);
    await b.page.getByTestId('tab-history').click();
    await expect(b.page.getByTestId(`shot-row-${shotId}`)).toHaveCount(0);
    await b.ctx.close();
  });

  test('a stale offline edit from B does not bring the deleted shot back', async ({ page, api, browser }) => {
    const { b, shotId } = await twoDevicesWithOneShot(page, api!, browser);

    // B goes offline (API unreachable) and edits the shot locally: rating 3 → 5.
    b.state.cutOff = true;
    await localWrite(b.page, 'shots', shotId, { rating: 5 });

    // Meanwhile A deletes it and syncs.
    await deleteOnA(page, shotId);

    // B reconnects and pushes its stale live version: rejected as `deleted`, tombstone applied.
    b.state.cutOff = false;
    await b.page.reload();
    await expect(b.page.getByTestId('sync-status')).toBeVisible();
    await expect
      .poll(async () => b.page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((res) => {
          const r = indexedDB.open('beanz');
          r.onsuccess = () => res(r.result);
        });
        const n = await new Promise<number>((res) => {
          const g = db.transaction('outbox').objectStore('outbox').count();
          g.onsuccess = () => res(g.result);
        });
        db.close();
        return n;
      }), { timeout: 15_000 })
      .toBe(0);
    await b.page.getByTestId('tab-history').click();
    await expect(b.page.getByTestId(`shot-row-${shotId}`)).toHaveCount(0);

    // The server still has it deleted (no resurrection), with A's tombstone untouched.
    expect(await serverItems(api!, '/api/shots')).toHaveLength(0);
    const tomb = (await serverPull(api!)).shots.find((s) => s.id === shotId);
    expect(tomb?.deletedAt).toBeTruthy();
    expect(tomb?.rating).toBe(3);

    // A stays clean after another sync, and a third, fresh device never sees the shot.
    await page.reload();
    await expectSynced(page);
    await page.getByTestId('tab-history').click();
    await expect(page.getByTestId(`shot-row-${shotId}`)).toHaveCount(0);
    const c = await device(browser, api!);
    await c.page.goto('/history');
    await expect(c.page.getByTestId('recommendation').or(c.page.locator('.shot-list, [data-testid="history-go-brew"]')).first()).toBeVisible({ timeout: 15_000 });
    await expectSynced(c.page);
    await expect(c.page.locator('[data-testid^="shot-row-"]')).toHaveCount(0);
    await c.ctx.close();
    await b.ctx.close();
  });

  test('after a stale edit loses to a delete, B’s badge does not report an error (CONTRACTS §4: `deleted` = drop + apply tombstone)', async ({ page, api, browser }) => {
    // BUG (owner: frontend-ux, apps/web/src/data/sync-engine.ts runOnce step 4): every
    // non-retryable rejection is pushed to meta.flagged, including `deleted`. CONTRACTS §4 says a
    // `deleted` rejection is just dropped from the outbox and the tombstone applied (deletes win,
    // nothing for the person to fix). Today B's badge turns red "1 not synced" ("Beanz will
    // retry", which it won't) and Brew shows "1 change couldn't be saved to your account" until
    // dismissed. Remove test.fail() once `deleted` is no longer flagged.
    test.fail();
    const { b, shotId } = await twoDevicesWithOneShot(page, api!, browser);
    b.state.cutOff = true;
    await localWrite(b.page, 'shots', shotId, { rating: 5 });
    await deleteOnA(page, shotId);
    b.state.cutOff = false;
    await b.page.reload();
    await expect(b.page.getByTestId('sync-status')).toBeVisible();
    await expect(b.page.getByTestId(`shot-row-${shotId}`)).toHaveCount(0);
    await expect(b.page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced', { timeout: 10_000 });
    await b.ctx.close();
  });
});
