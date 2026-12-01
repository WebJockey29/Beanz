import { expect, test as base, type Page } from '@playwright/test';

/** Failure screenshots also go here (outside the repo) so the manager can open them. */
export const SHOT_DIR = process.env.E2E_SHOT_DIR ?? '/tmp/claude-0/-home-user-Beanz/1ca5e01c-64fd-5e97-a6a2-ee1c49e55af9/scratchpad/e2e';

/**
 * Console noise that is not a product bug. Keep this list short and explain every entry.
 */
const IGNORED_CONSOLE = [
  // Chromium prints this for the dev server's HMR socket when a test tears the page down mid-connect.
  /WebSocket connection to 'ws:\/\/localhost:\d+\/.*' failed/,
];

type Fixtures = {
  /** Console errors and uncaught page errors seen during the test. Asserted empty after each test. */
  pageErrors: string[];
};

/**
 * `test` with an automatic guard: any `console.error` or uncaught exception on the page fails
 * the test (React dev warnings land here too). Opt out per test with `test.info().annotations`
 * type `allow-console-errors`.
 */
export const test = base.extend<Fixtures>({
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
