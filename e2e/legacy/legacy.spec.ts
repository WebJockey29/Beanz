import { expect, test } from '../support/fixtures';

/**
 * Legacy app regression baseline (legacy/, served statically on :5173). It is the behaviour
 * reference for the new app until it is replaced. Selectors are the legacy ids.
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('first run: bag form and example are offered, no recommendation yet', async ({ page }) => {
  await expect(page.locator('#bag-form')).toBeVisible();
  await expect(page.locator('#example-row')).toBeVisible();
  await expect(page.locator('#rec')).toBeHidden();
  await expect(page.locator('#machine-caption')).toHaveText('Add your beans to get a starting grind.');
});

test('add a bag → starting grind by roast; log a fast sour shot → go finer; persists in localStorage', async ({ page }) => {
  await page.locator('#bag-name').fill('E2E Ethiopia Guji');
  await page.locator('#bag-roast').selectOption('medium');
  await page.getByRole('button', { name: 'Start dialing in' }).click();

  await expect(page.locator('#bag-select')).toContainText('E2E Ethiopia Guji');
  await expect(page.locator('#machine-caption')).toHaveText(/Fresh beans: start at grind \d+/);
  const start = Number(await page.locator('#setting').inputValue());
  expect(start).toBeGreaterThanOrEqual(1);
  expect(start).toBeLessThanOrEqual(16);
  expect(start).toBe(5); // medium roast default with no history (Breville "start at 5")

  await page.locator('#time').fill('18');
  await page.locator('#yield').fill('36');
  await page.locator('#taste').selectOption('sour');
  await page.getByRole('button', { name: /Log shot/ }).click();

  const rec = page.locator('#rec');
  await expect(rec).toBeVisible();
  await expect(rec).toHaveClass(/\bfast\b/);
  await expect(rec.locator('h2')).toHaveText('Too fast, go finer');
  const next = Number((await rec.locator('.big').innerText()).replace(/\D+/g, ''));
  expect(next, 'next setting is finer (lower) after a fast shot').toBeLessThan(start);
  await expect(page.locator('#setting')).toHaveValue(String(next));
  await expect(page.locator('#shots tr')).toHaveCount(1);

  // A slow, bitter shot at the new setting moves back coarser.
  await page.locator('#setting').fill(String(next));
  await page.locator('#time').fill('38');
  await page.locator('#yield').fill('36');
  await page.locator('#taste').selectOption('bitter');
  await page.getByRole('button', { name: /Log shot/ }).click();
  await expect(rec.locator('h2')).toHaveText('Too slow, go coarser');
  const third = Number((await rec.locator('.big').innerText()).replace(/\D+/g, ''));
  expect(third).toBeGreaterThan(next);
  expect(third).toBeLessThanOrEqual(start);

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('beanz.v1') ?? 'null'));
  expect(stored.bags).toHaveLength(1);
  expect(stored.bags[0]).toMatchObject({ name: 'E2E Ethiopia Guji', roast: 'medium' });
  expect(stored.bags[0].shots).toHaveLength(2);
  expect(stored.bags[0].shots[0]).toMatchObject({ setting: start, dose: 18, time: 18, yield: 36, taste: 'sour' });
  expect(stored.currentId).toBe(stored.bags[0].id);

  await page.reload();
  await expect(page.locator('#bag-select')).toContainText('E2E Ethiopia Guji');
  await expect(page.locator('#shots tr')).toHaveCount(2);
  await expect(page.locator('#rec')).toBeVisible();
});

test('in-window balanced shot → dialled in, keep the setting', async ({ page }) => {
  await page.locator('#bag-name').fill('E2E Balanced');
  await page.getByRole('button', { name: 'Start dialing in' }).click();
  const start = await page.locator('#setting').inputValue();
  await page.locator('#time').fill('27');
  await page.locator('#yield').fill('36');
  await page.locator('#taste').selectOption('balanced');
  await page.getByRole('button', { name: /Log shot/ }).click();
  await expect(page.locator('#rec h2')).toHaveText('Dialed in, keep this setting');
  await expect(page.locator('#setting')).toHaveValue(start);
});

test('example bag gives a recommendation and learned stats', async ({ page }) => {
  await page.getByRole('button', { name: 'Try an example bag' }).click();
  await expect(page.locator('#bag-select')).toContainText('Example: Brazil Cerrado');
  await expect(page.locator('#rec')).toBeVisible();
  await expect(page.locator('#rec .big')).toHaveText(/Grind \d+/);
  await expect(page.locator('#shots tr')).toHaveCount(3);
  await expect(page.locator('#learned dt').first()).toBeVisible();
});

test('two-tap delete removes the bag', async ({ page }) => {
  await page.getByRole('button', { name: 'Try an example bag' }).click();
  await page.locator('#delete-bag').click();
  await expect(page.locator('#delete-bag')).toHaveText('Tap to confirm');
  await page.locator('#delete-bag').click();
  await expect(page.locator('#bag-select')).toContainText('No beans yet');
  await expect(page.locator('#rec')).toBeHidden();
});
