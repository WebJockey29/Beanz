import { demo, DEMO, expect, expectNoHorizontalOverflow, onboard, test } from '../support/fixtures';

/**
 * Web shell smoke (Vite dev server, phone viewport 375 × 667). Since Phase 1 the app runs on
 * IndexedDB + sync, so screen-level tests load the Phase 0 fixtures with `?seed=demo` into the
 * test's fresh, empty context (network sync off). First-run tests start from an empty device.
 * Every test also fails on any console error or uncaught page error (see support/fixtures).
 */

const EXPRESS = DEMO.express;
const NICHE = DEMO.niche;

const TABS = [
  { testid: 'tab-brew', path: '/', title: 'Brew', key: 'recommendation' },
  { testid: 'tab-beans', path: '/beans', title: 'Beans', key: 'beans-list' },
  { testid: 'tab-machines', path: '/machines', title: 'Machines', key: 'machines-list' },
  { testid: 'tab-history', path: '/history', title: 'History', key: 'learning-summary' },
] as const;

test.describe('tabs and navigation', () => {
  for (const tab of TABS) {
    test(`${tab.title} tab loads directly with its key content`, async ({ page }) => {
      await page.goto(demo(tab.path));
      await expect(page.getByRole('heading', { level: 1, name: tab.title })).toBeVisible();
      await expect(page.getByTestId(tab.key)).toBeVisible();
      await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced');
      await expect(page.getByTestId(tab.testid)).toHaveAttribute('aria-current', 'page');
      await expectNoHorizontalOverflow(page);
    });
  }

  test('tab bar navigates between all four tabs and back', async ({ page }) => {
    await page.goto(demo('/'));
    for (const tab of [...TABS.slice(1), TABS[0]]) {
      await page.getByTestId(tab.testid).click();
      await expect(page).toHaveURL(new RegExp(`${tab.path === '/' ? '/$' : tab.path + '$'}`));
      await expect(page.getByRole('heading', { level: 1, name: tab.title })).toBeVisible();
      await expect(page.getByTestId(tab.testid)).toHaveAttribute('aria-current', 'page');
      // Only one tab is current at a time.
      await expect(page.locator('nav[aria-label="Main"] [aria-current="page"]')).toHaveCount(1);
    }
  });

  test('browser back/forward follow the tab history', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('tab-machines').click();
    await expect(page).toHaveURL(/\/machines$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/(\?seed=demo)?$/);
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1, name: 'Machines' })).toBeVisible();
  });

  test('unknown route falls back to Brew inside the shell', async ({ page }) => {
    await page.goto(demo('/does-not-exist'));
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(page.getByTestId('tab-brew')).toBeVisible();
  });

  test('focus moves to <main> on route change and the skip link targets it', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('tab-beans').click();
    await expect(page.locator('main#main')).toBeFocused();
    await expect(page.locator('a.skip-link')).toHaveAttribute('href', '#main');
  });
});

test.describe('Brew: recommendation', () => {
  test('shows the grind numeral, confidence, recipe and the why disclosure', async ({ page }) => {
    await page.goto(demo('/'));
    const rec = page.getByTestId('recommendation');
    await expect(rec).toBeVisible();
    await expect(page.getByTestId('rec-setting')).toHaveText(/^\s*\d+(\.\d+)?\s*$/);
    await expect(page.getByTestId('rec-confidence')).not.toBeEmpty();
    await expect(page.getByTestId('rec-dose')).toHaveText(/\d+ g/);
    await expect(page.getByTestId('brew-change-bean')).toBeVisible();

    const why = page.getByTestId('rec-why-toggle');
    await expect(why).toHaveAttribute('aria-expanded', 'false');
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'true');
    const reasons = page.locator(`[id="${await why.getAttribute('aria-controls')}"]`);
    await expect(reasons).toBeVisible();
    await why.click();
    await expect(reasons).toBeHidden();
  });

  // Above the fold at 375 × 667 (UX_DESIGN §5.3): numeral and recipe fully in the first viewport.
  const expectAboveFold = async (page: import('@playwright/test').Page) => {
    for (const id of ['rec-setting', 'rec-dose']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, id).not.toBeNull();
      expect(box!.y + box!.height, `${id} above the fold`).toBeLessThanOrEqual(667);
    }
  };

  test('numeral and recipe are above the fold on first run (no beans yet)', async ({ page }) => {
    await onboard(page);
    await expect(page.getByTestId('brew-add-beans')).toBeVisible();
    await expectAboveFold(page);
  });

  test('numeral and recipe are above the fold with a bean in use', async ({ page }) => {
    // Fixed (was bug 4): the reasons moved below the recipe, so the recipe fits at 375 × 667.
    await page.goto(demo('/'));
    await expect(page.getByTestId('brew-change-bean')).toBeVisible();
    await expectAboveFold(page);
  });

  test('"Change" goes to Beans', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('brew-change-bean').click();
    await expect(page).toHaveURL(/\/beans$/);
  });
});

test.describe('Brew: log a shot', () => {
  test('grind stepper moves by one step and is prefilled with the recommendation', async ({ page }) => {
    await page.goto(demo('/'));
    const grind = page.getByTestId('shot-grind');
    const start = Number(await page.getByTestId('rec-setting').innerText());
    await expect(grind).toHaveValue(String(start));
    await page.getByTestId('grind-finer').click();
    await expect(grind).toHaveValue(String(start - 1));
    await page.getByTestId('grind-coarser').click();
    await page.getByTestId('grind-coarser').click();
    await expect(grind).toHaveValue(String(start + 1));
  });

  test('feedback chips toggle (aria-pressed) and too fast / too slow are exclusive', async ({ page }) => {
    await page.goto(demo('/'));
    const chips = ['great', 'sour', 'bitter', 'harsh', 'watery', 'too_fast', 'too_slow', 'channeling'];
    for (const c of chips) await expect(page.getByTestId(`chip-${c}`)).toHaveAttribute('aria-pressed', 'false');

    await page.getByTestId('chip-sour').click();
    await page.getByTestId('chip-too_fast').click();
    await expect(page.getByTestId('chip-sour')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('chip-too_fast')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('chip-too_slow').click();
    await expect(page.getByTestId('chip-too_slow')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('chip-too_fast')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('chip-sour')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('chip-sour').click();
    await expect(page.getByTestId('chip-sour')).toHaveAttribute('aria-pressed', 'false');
  });

  test('rating selects and clears on a second tap', async ({ page }) => {
    await page.goto(demo('/'));
    const four = page.getByTestId('rating-4');
    await four.click();
    await expect(four).toHaveAttribute('aria-checked', 'true');
    await four.click();
    await expect(four).toHaveAttribute('aria-checked', 'false');
  });

  test('inline validation keeps the input and shows the error next to the field', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('shot-dose').fill('99');
    await page.getByTestId('shot-time').fill('400');
    await page.getByTestId('shot-save').click();
    await expect(page.getByTestId('shot-dose')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('shot-time')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('shot-dose')).toHaveValue('99');
    await expect(page.getByText('Enter a dose between 1 and 40 g')).toBeVisible();
    await expect(page.getByTestId('toast')).toHaveCount(0);
  });

  test('ten-second path: time, yield, chips, save → toast with Undo, form resets', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('shot-time').fill('22');
    await page.getByTestId('shot-yield').fill('38');
    await page.getByTestId('chip-too_fast').click();
    await page.getByTestId('chip-sour').click();
    await page.getByTestId('shot-add-note').click();
    await page.getByTestId('shot-note').fill('e2e note');
    await page.getByTestId('shot-save').click();

    const toast = page.getByTestId('toast');
    await expect(toast).toContainText(/Shot saved at grind \d+/);
    await expect(page.getByTestId('toast-action')).toHaveText('Undo');
    await expect(page.getByTestId('shot-time')).toHaveValue('');
    await expect(page.getByTestId('shot-yield')).toHaveValue('');
    await expect(page.getByTestId('chip-sour')).toHaveAttribute('aria-pressed', 'false');
  });

  test('Undo on the save toast confirms with "Shot removed"', async ({ page }) => {
    await page.goto(demo('/'));
    await page.getByTestId('shot-time').fill('22');
    await page.getByTestId('shot-save').click();
    await expect(page.getByTestId('toast-action')).toHaveText('Undo');
    await page.getByTestId('toast-action').click();
    await expect(page.getByTestId('toast')).toContainText('Shot removed', { timeout: 3_000 });
  });
});

test.describe('forced view states (?state=)', () => {
  const screens = [
    { path: '/', emptyAction: 'brew-start-setup' },
    { path: '/beans', emptyAction: null },
    { path: '/machines', emptyAction: 'machines-empty-add' },
    { path: '/history', emptyAction: 'history-go-brew' },
  ];
  for (const s of screens) {
    test(`${s.path} renders loading, empty and error`, async ({ page }) => {
      await page.goto(demo(`${s.path}?state=loading`));
      await expect(page.getByTestId('loading-state')).toBeVisible();
      await expect(page.getByTestId('loading-state')).toHaveAttribute('aria-busy', 'true');

      await page.goto(demo(`${s.path}?state=empty`));
      await expect(page.getByTestId('loading-state')).toHaveCount(0);
      await expect(page.locator('.state:not(.state--error)')).toBeVisible();
      if (s.emptyAction) await expect(page.getByTestId(s.emptyAction)).toBeVisible();

      await page.goto(demo(`${s.path}?state=error`));
      await expect(page.getByTestId('error-state')).toBeVisible();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByTestId('retry')).toBeVisible();
      await page.getByTestId('retry').click();
      await expect(page.getByTestId('error-state')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
    });
  }

  test('Brew empty state leads to onboarding', async ({ page }) => {
    await page.goto(demo('/?state=empty'));
    await page.getByTestId('brew-start-setup').click();
    await expect(page).toHaveURL(/\/welcome$/);
  });
});

test.describe('sync badge states (?sync= / ?offline=1 / real offline)', () => {
  for (const phase of ['pending', 'syncing', 'error'] as const) {
    test(`?sync=${phase}`, async ({ page }) => {
      await page.goto(demo(`/?sync=${phase}`));
      await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', phase);
    });
  }

  test('?offline=1 shows Offline badge, Brew still works and the save toast says "on this phone"', async ({ page }) => {
    await page.goto(demo('/?offline=1'));
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'offline');
    await expect(page.getByTestId('sync-status')).toContainText('Offline');
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await page.getByTestId('shot-time').fill('27');
    await page.getByTestId('shot-save').click();
    await expect(page.getByTestId('toast')).toContainText('Shot saved on this phone');
  });

  test('real network loss flips the badge to offline and back', async ({ page, context }) => {
    await page.goto(demo('/'));
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced');
    await context.setOffline(true);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'offline');
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-phase', 'synced');
  });
});

test.describe('scan flow stages (?stage=)', () => {
  test('capture: camera + library inputs, manual entry link', async ({ page }) => {
    await page.goto(demo('/beans/scan'));
    await expect(page.getByRole('heading', { level: 1, name: 'Scan a bag' })).toBeVisible();
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    await expect(page.getByTestId('scan-choose-photo')).toBeEnabled();
    await expect(page.getByTestId('scan-file-input')).toHaveAttribute('capture', 'environment');
    await expect(page.getByTestId('scan-file-input')).toHaveAttribute('accept', 'image/*');
    await expect(page.getByTestId('scan-library-input')).not.toHaveAttribute('capture', /.*/);
    await page.getByTestId('scan-manual').click();
    await expect(page).toHaveURL(/\/beans\/new$/);
  });

  test('uploading: progressbar with values and Cancel', async ({ page }) => {
    await page.goto(demo('/beans/scan?stage=uploading'));
    await expect(page.getByTestId('scan-uploading')).toBeVisible();
    const bar = page.getByRole('progressbar');
    await expect(bar).toHaveAttribute('aria-valuenow', /\d+/);
    await expect(bar).toHaveAttribute('aria-valuemax', '100');
    await page.getByTestId('scan-cancel').click();
    await expect(page.getByTestId('scan-take-photo')).toBeVisible();
  });

  test('review: prefilled bean form, low-confidence flags match the summary and clear on edit', async ({ page }) => {
    await page.goto(demo('/beans/scan?stage=review'));
    await expect(page.getByRole('heading', { level: 1, name: 'Check the details' })).toBeVisible();
    await expect(page.getByTestId('bean-form')).toBeVisible();
    await expect(page.getByTestId('bean-name')).not.toHaveValue('');
    const flags = page.locator('[data-testid^="bean-flag-"]');
    const n = await flags.count();
    expect(n).toBeGreaterThan(0);
    await expect(page.getByTestId('scan-summary')).toContainText(`${n} field`);

    await page.getByTestId('bean-variety').fill('Typica');
    await expect(page.getByTestId('bean-flag-variety')).toHaveCount(0);
    await expect(page.getByTestId('scan-review-retake')).toBeVisible();
  });

  test('review → Save bean → Brew with a toast', async ({ page }) => {
    await page.goto(demo('/beans/scan?stage=review'));
    const name = await page.getByTestId('bean-name').inputValue();
    await page.getByTestId('bean-save').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('toast')).toContainText(`${name} saved`);
  });

  test('error: alert with Retake and manual entry', async ({ page }) => {
    await page.goto(demo('/beans/scan?stage=error'));
    await expect(page.getByTestId('error-state')).toBeVisible();
    await expect(page.getByTestId('scan-error-manual')).toBeVisible();
    await page.getByTestId('scan-retake').click();
    await expect(page.getByTestId('scan-take-photo')).toBeVisible();
  });

  test('offline: camera buttons disabled, notice shown, manual entry still available', async ({ page }) => {
    await page.goto(demo('/beans/scan?offline=1'));
    await expect(page.getByTestId('scan-offline')).toBeVisible();
    await expect(page.getByTestId('scan-take-photo')).toBeDisabled();
    await expect(page.getByTestId('scan-choose-photo')).toBeDisabled();
    await expect(page.getByTestId('scan-manual')).toBeVisible();
  });

  test('choosing the fixture photo runs uploading → review (mock, client-side)', async ({ page }) => {
    // The demo upload is short: under a loaded parallel run the uploading stage (and its thumbnail) could
    // come and go between two polls of toBeVisible() (seen once in the Phase 5 full run). Record what was
    // rendered with a MutationObserver instead, so the check no longer depends on polling timing.
    await page.addInitScript(() => {
      const seen: Record<string, boolean> = {};
      (window as unknown as { __seen: Record<string, boolean> }).__seen = seen;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="scan-uploading"]')) seen.uploading = true;
        if (document.querySelector('[data-testid="scan-uploading"] img[alt="Your photo of the bag"]')) seen.thumb = true;
      }).observe(document, { childList: true, subtree: true, attributes: true });
    });
    await page.goto(demo('/beans/scan'));
    await page.getByTestId('scan-library-input').setInputFiles('e2e/fixtures/bag-synthetic.jpg');
    await expect(page.getByTestId('bean-form')).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { __seen: Record<string, boolean> }).__seen)).toEqual({ uploading: true, thumb: true });
  });
});

test.describe('beans', () => {
  test('Beans actions lead to scan and manual entry', async ({ page }) => {
    await page.goto(demo('/beans'));
    await page.getByTestId('beans-scan').click();
    await expect(page).toHaveURL(/\/beans\/scan$/);
    await page.getByTestId('header-back').click();
    await expect(page).toHaveURL(/\/beans$/);
    await page.getByTestId('beans-manual').click();
    await expect(page).toHaveURL(/\/beans\/new$/);
  });

  test('manual entry requires a name', async ({ page }) => {
    await page.goto(demo('/beans/new'));
    await expect(page.getByTestId('bean-name')).toHaveValue('');
    await expect(page.locator('[data-testid^="bean-flag-"]')).toHaveCount(0);
    await page.getByTestId('bean-save').click();
    await expect(page.getByTestId('bean-name')).toHaveAttribute('aria-invalid', 'true');
    await page.getByTestId('bean-name').fill('E2E Kenya AA');
    await page.getByTestId('bean-save').click();
    await expect(page.getByTestId('toast')).toContainText('E2E Kenya AA');
  });
});

test.describe('machines', () => {
  test('list marks the machine in use and offers "Use this machine" for others', async ({ page }) => {
    await page.goto(demo('/machines'));
    await expect(page.getByTestId(`machine-row-${EXPRESS}`)).toContainText('In use');
    await expect(page.getByTestId(`machine-activate-${NICHE}`)).toBeVisible();
    await expect(page.getByTestId(`machine-activate-${EXPRESS}`)).toHaveCount(0);
  });

  test('edit form is prefilled with every field group', async ({ page }) => {
    await page.goto(demo('/machines'));
    await page.getByTestId(`machine-edit-${EXPRESS}`).click();
    await expect(page).toHaveURL(new RegExp(`/machines/${EXPRESS}$`));
    await expect(page.getByTestId('machine-name')).toHaveValue('Barista Express');
    await expect(page.getByTestId('machine-brand')).toHaveValue('Sage');
    await expect(page.getByTestId('machine-scale-min')).toHaveValue('1');
    await expect(page.getByTestId('machine-scale-max')).toHaveValue('16');
    await expect(page.getByTestId('machine-step')).toHaveValue('1');
    await expect(page.getByTestId('machine-adjust-stepped')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('machine-secondary-toggle')).toHaveAttribute('aria-checked', 'true');
    for (const id of ['machine-secondary-name', 'machine-secondary-min', 'machine-secondary-max', 'machine-secondary-value']) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    for (const id of ['machine-dose', 'machine-ratio', 'machine-time-min', 'machine-time-max']) {
      await expect(page.getByTestId(id)).not.toHaveValue('');
    }
    await expect(page.getByTestId('machine-delete')).toBeVisible();
    await expect(page.getByTestId('machine-preset')).toHaveCount(0);
  });

  test('secondary switch hides/shows its fields; stepless can be selected', async ({ page }) => {
    await page.goto(demo(`/machines/${EXPRESS}`));
    await page.getByTestId('machine-secondary-toggle').click();
    await expect(page.getByTestId('machine-secondary-name')).toHaveCount(0);
    await page.getByTestId('machine-secondary-toggle').click();
    await expect(page.getByTestId('machine-secondary-name')).toBeVisible();
    await page.getByTestId('machine-adjust-stepless').click();
    await expect(page.getByTestId('machine-adjust-stepless')).toHaveAttribute('aria-checked', 'true');
  });

  test('cross-field validation: coarsest must be above finest', async ({ page }) => {
    await page.goto(demo(`/machines/${EXPRESS}`));
    await page.getByTestId('machine-scale-max').fill('0');
    await page.getByTestId('machine-save').click();
    await expect(page.getByTestId('machine-scale-max')).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(new RegExp(`/machines/${EXPRESS}(\\?seed=demo)?$`));
  });

  test('new machine: preset fills the scale, save returns to the list with a toast', async ({ page }) => {
    await page.goto(demo('/machines'));
    await page.getByTestId('machines-add').click();
    await expect(page).toHaveURL(/\/machines\/new$/);
    await expect(page.getByTestId('machine-delete')).toHaveCount(0);
    await page.getByTestId('machine-preset').selectOption('sage-barista-express');
    await expect(page.getByTestId('machine-name')).not.toHaveValue('');
    await expect(page.getByTestId('machine-scale-min')).toHaveValue('1');
    await expect(page.getByTestId('machine-scale-max')).toHaveValue('16');
    await page.getByTestId('machine-name').fill('E2E Express #2');
    await page.getByTestId('machine-save').click();
    await expect(page).toHaveURL(/\/machines$/);
    await expect(page.getByTestId('toast')).toContainText('E2E Express #2 added');
    await expect(page.getByTestId('machines-list')).toContainText('E2E Express #2');
  });

  test('delete asks for confirmation in a sheet; cancel keeps, confirm leaves', async ({ page }) => {
    await page.goto(demo(`/machines/${EXPRESS}`));
    await page.getByTestId('machine-delete').click();
    const sheet = page.getByTestId('machine-delete-dialog');
    await expect(sheet).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByTestId('machine-delete-dialog-cancel').click();
    await expect(sheet).toBeHidden();
    await page.getByTestId('machine-delete').click();
    await page.getByTestId('machine-delete-dialog-confirm').click();
    await expect(page).toHaveURL(/\/machines$/);
    await expect(page.getByTestId('toast')).toContainText('deleted');
  });

  test('unknown machine id shows the deleted-elsewhere state', async ({ page }) => {
    await page.goto(demo('/machines/00000000-0000-4000-8000-0000000000ff'));
    await expect(page.getByTestId('machine-missing')).toBeVisible();
  });
});

test.describe('history', () => {
  test('learning summary, chart with text alternative and bag shots', async ({ page }) => {
    await page.goto(demo('/history'));
    await expect(page.getByTestId('learning-summary')).toBeVisible();
    await expect(page.getByTestId('learning-chart')).toBeVisible();
    await expect(page.locator('[data-testid^="history-bag-"]').first()).toBeVisible();
    await expect(page.locator('[data-testid^="shot-row-"]').first()).toBeVisible();
  });

  test('machine switcher shows the per-machine empty state', async ({ page }) => {
    await page.goto(demo('/history'));
    const niche = page.locator('[data-testid^="history-machine-"]').filter({ hasText: 'Niche' });
    await niche.click();
    await expect(niche).toHaveAttribute('aria-checked', 'true');
    // Mock data has no Niche shots (UX_DESIGN §5.6 empty-per-machine state).
    await expect(page.getByTestId('history-go-brew')).toBeVisible();
  });
});

test.describe('onboarding (/welcome), empty device', () => {
  test('an empty device opens onboarding instead of Brew', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  });

  test('three steps without the tab bar: preset → beans → first guess → Brew', async ({ page }) => {
    await page.goto('/welcome');
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    // Phase 1 presets: the Barista Express (default) and "Something else".
    await expect(page.locator('[data-testid^="onboarding-preset-"]')).toHaveCount(2);
    await expect(page.getByTestId('onboarding-preset-sage-barista-express')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('onboarding-preset-custom').click();
    await page.getByTestId('onboarding-preset-sage-barista-express').click();
    await expect(page.getByTestId('onboarding-preset-sage-barista-express')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('onboarding-next').click();

    await expect(page.getByTestId('onboarding-scan')).toBeVisible();
    await expect(page.getByTestId('onboarding-manual')).toBeVisible();
    await page.getByTestId('onboarding-back').click();
    await expect(page.getByTestId('onboarding-preset-sage-barista-express')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('onboarding-next').click();
    await page.getByTestId('onboarding-skip-beans').click();

    await expect(page.getByTestId('onboarding-guess')).toHaveText(/^Start at \d+$/);
    await expect(page.getByTestId('onboarding-finish')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByTestId('onboarding-finish').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('recommendation')).toBeVisible();
    // Back then Continue with the same choice must not create a second machine.
    await page.goto('/machines');
    await expect(page.locator('[data-testid^="machine-row-"]')).toHaveCount(1);
  });

  test('"Something else" reveals finest/coarsest fields and validates them', async ({ page }) => {
    await page.goto('/welcome');
    await expect(page.getByTestId('onboarding-custom-min')).toHaveCount(0);
    await page.getByTestId('onboarding-preset-custom').click();
    await expect(page.getByTestId('onboarding-custom-min')).toBeVisible();
    await expect(page.getByTestId('onboarding-custom-max')).toBeVisible();
    await page.getByTestId('onboarding-custom-max').fill('0');
    await page.getByTestId('onboarding-next').click();
    await expect(page.getByTestId('onboarding-custom-max')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('onboarding-scan')).toHaveCount(0);
  });

  test('Skip lands on the Brew empty state; Scan goes to the scan screen', async ({ page }) => {
    await page.goto('/welcome');
    await page.getByTestId('onboarding-skip').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('brew-start-setup')).toBeVisible();
    await page.getByTestId('brew-start-setup').click();
    await expect(page).toHaveURL(/\/welcome$/);
    await page.getByTestId('onboarding-next').click();
    await page.getByTestId('onboarding-scan').click();
    await expect(page).toHaveURL(/\/beans\/scan$/);
  });
});

test.describe('layout at 375 px', () => {
  const paths = ['/', '/beans', '/beans/scan', '/beans/scan?stage=review', '/beans/new', '/machines', '/machines/new', `/machines/${EXPRESS}`, '/history', '/welcome'];
  for (const p of paths) {
    test(`no horizontal overflow on ${p}`, async ({ page }) => {
      await page.goto(demo(p));
      await expect(page.locator('h1').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  }

  test('touch targets: tab links and primary buttons are at least 44 × 44', async ({ page }) => {
    await page.goto(demo('/'));
    const targets = page.locator('nav[aria-label="Main"] a, [data-testid="shot-save"], [data-testid="grind-finer"], [data-testid="grind-coarser"], [data-testid^="chip-"]');
    const n = await targets.count();
    const small: string[] = [];
    for (let i = 0; i < n; i++) {
      const el = targets.nth(i);
      const box = await el.boundingBox();
      if (box && (box.width < 44 || box.height < 44)) small.push(`${await el.getAttribute('data-testid')} ${box.width.toFixed(0)}×${box.height.toFixed(0)}`);
    }
    expect(small, 'targets under 44 × 44 px').toEqual([]);
  });
});
