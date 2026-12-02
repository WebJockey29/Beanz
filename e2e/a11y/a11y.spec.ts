import AxeBuilder from '@axe-core/playwright';
import { demo, expect, test } from '../support/fixtures';

/**
 * Accessibility smoke.
 *  1. Hard check: every visible form control and button/link has a non-empty accessible name.
 *  2. axe-core (WCAG 2.x A/AA): `critical` violations fail the test; everything else is
 *     printed and attached as a report so it can be triaged without blocking.
 */

const EXPRESS = '6f1c2a40-0000-4000-8000-000000000001';

const PAGES: { name: string; path: string; prepare?: (p: import('@playwright/test').Page) => Promise<void> }[] = [
  { name: 'Brew', path: '/' },
  { name: 'Brew with note open', path: '/', prepare: async (p) => p.getByTestId('shot-add-note').click() },
  { name: 'Beans', path: '/beans' },
  { name: 'Scan capture', path: '/beans/scan' },
  { name: 'Scan uploading', path: '/beans/scan?stage=uploading' },
  { name: 'Scan review', path: '/beans/scan?stage=review' },
  { name: 'Scan error', path: '/beans/scan?stage=error' },
  { name: 'Scan offline', path: '/beans/scan?offline=1' },
  // Phase 3 scan states (UX_DESIGN §5.2): not set up, and each designed error view.
  { name: 'Scan not set up', path: '/beans/scan?scanReady=0' },
  { name: 'Scan review, More details open', path: '/beans/scan?stage=review', prepare: async (p) => {
    const more = p.getByTestId('bean-more');
    if ((await more.getAttribute('open')) === null) await p.getByTestId('bean-more-toggle').click();
  } },
  ...(['offline', 'too_large', 'unsupported', 'not_coffee', 'unreadable', 'rate_limited', 'upstream', 'not_set_up', 'locked', 'bad_photo'] as const).map((kind) => ({
    name: `Scan error: ${kind}`,
    path: `/beans/scan?stage=error&error=${kind}`,
  })),
  { name: 'New bean', path: '/beans/new' },
  // Phase 5: edit a bean (§5.5b). Dialogs, the next-bag card, record problems, the sync-problems sheet and
  // the install hint need real state: they are axe-checked inside e2e/web/polish-phase5.spec.ts.
  { name: 'Edit bean', path: '/beans/b0000000-0000-4000-8000-000000000001', prepare: async (p) => expect(p.getByTestId('bean-form')).toBeVisible() },
  { name: 'Edit bean, unknown id', path: '/beans/00000000-0000-4000-8000-00000000dead', prepare: async (p) => expect(p.getByTestId('bean-edit-missing')).toBeVisible() },
  { name: 'Machines', path: '/machines' },
  { name: 'New machine', path: '/machines/new' },
  { name: 'Edit machine', path: `/machines/${EXPRESS}` },
  { name: 'History', path: '/history' },
  { name: 'Onboarding step 1 (custom)', path: '/welcome', prepare: async (p) => p.getByTestId('onboarding-preset-custom').click() },
  { name: 'Onboarding step 2', path: '/welcome', prepare: async (p) => p.getByTestId('onboarding-next').click() },
  { name: 'Brew error', path: '/?state=error' },
  { name: 'Machines empty', path: '/machines?state=empty' },
];

for (const pg of PAGES) {
  test.describe(pg.name, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(demo(pg.path));
      await expect(page.locator('h1').first()).toBeVisible();
      if (pg.prepare) await pg.prepare(page);
    });

    test('every visible control has an accessible name', async ({ page }) => {
      const controls = page.locator(
        'input:not([type=hidden]), select, textarea, button, a[href], [role=button], [role=radio], [role=switch], [role=checkbox], [role=progressbar]',
      ).filter({ visible: true });
      const n = await controls.count();
      expect(n).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const el = controls.nth(i);
        // Radix mirrors radios/switches into aria-hidden native inputs for form submission; not exposed to AT.
        if (await el.evaluate((e) => !!e.closest('[aria-hidden="true"]'))) continue;
        const desc = (await el.getAttribute('data-testid')) ?? (await el.evaluate((e) => e.outerHTML.slice(0, 120)));
        await expect(el, `accessible name for ${desc}`).toHaveAccessibleName(/\S/, { timeout: 1_000 });
      }
    });

    test('axe: no critical WCAG A/AA violations', async ({ page }, testInfo) => {
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(results.passes.length, 'axe ran rules').toBeGreaterThan(10);
      const summary = results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
      }));
      if (summary.length) {
        console.log(`[axe] ${pg.name} (${pg.path}): ${JSON.stringify(summary)}`);
        await testInfo.attach('axe-violations', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
        for (const v of summary) testInfo.annotations.push({ type: `axe-${v.impact}`, description: `${v.id}: ${v.help} (${v.nodes})` });
      }
      expect(summary.filter((v) => v.impact === 'critical'), 'critical axe violations').toEqual([]);
    });
  });
}

test('dark colour scheme also renders without critical axe issues on Brew', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, colorScheme: 'dark', baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto(demo('/'));
  await expect(page.getByTestId('recommendation')).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const summary = results.violations.map((v) => `${v.impact} ${v.id} (${v.nodes.length})`);
  if (summary.length) console.log(`[axe] Brew dark: ${summary.join('; ')}`);
  expect(results.violations.filter((v) => v.impact === 'critical')).toEqual([]);
  await ctx.close();
});
