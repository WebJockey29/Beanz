import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Beanz end-to-end harness (owner: e2e-tester).
 *
 * Servers (all started by Playwright, reused locally if already running):
 *   API      http://localhost:8787  in-memory PGlite, VISION_MODE=mock
 *   web dev  http://localhost:5174  Vite dev server (proxies /api to the API)
 *   preview  http://localhost:4174  `vite build` + `vite preview` (PWA: manifest + service worker)
 *   legacy   http://localhost:5173  the old vanilla app (behaviour reference)
 *
 * Locally the preinstalled Chromium at /opt/pw-browsers is used (never `playwright install`);
 * in CI, where that path doesn't exist, the browser comes from `npx playwright install chromium`.
 */
const LOCAL_CHROMIUM = '/opt/pw-browsers/chromium';
const executablePath = existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined;
const CI = !!process.env.CI;

export const PORTS = { api: 8787, web: 5174, preview: 4174, legacy: 5173 } as const;
const url = (port: number) => `http://localhost:${port}`;

/** Phone-sized Chromium: Pixel 7 profile (touch, mobile UA) at a 375 × 667 viewport. */
const phone = {
  ...devices['Pixel 7'],
  viewport: { width: 375, height: 667 },
  deviceScaleFactor: 1,
  launchOptions: { executablePath },
};

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : [['list']],
  use: {
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'phone',
      testMatch: /e2e\/(web|a11y)\/.*\.spec\.ts$/,
      use: { ...phone, baseURL: url(PORTS.web), serviceWorkers: 'block' },
    },
    {
      name: 'api',
      testMatch: /e2e\/api\/.*\.spec\.ts$/,
      use: { baseURL: url(PORTS.api), launchOptions: { executablePath } },
    },
    {
      name: 'model',
      testMatch: /e2e\/model\/.*\.spec\.ts$/,
    },
    {
      name: 'pwa',
      testMatch: /e2e\/pwa\/.*\.spec\.ts$/,
      use: { ...phone, baseURL: url(PORTS.preview), serviceWorkers: 'allow' },
    },
    {
      name: 'legacy',
      testMatch: /e2e\/legacy\/.*\.spec\.ts$/,
      use: { ...phone, baseURL: url(PORTS.legacy), serviceWorkers: 'block' },
    },
  ],
  webServer: [
    {
      name: 'api',
      command: 'npx tsx src/server.ts',
      cwd: 'apps/api',
      url: `${url(PORTS.api)}/api/health`,
      env: {
        PORT: String(PORTS.api),
        PGLITE_DATA_DIR: 'memory://',
        VISION_MODE: 'mock',
        NODE_ENV: 'test',
        CORS_ORIGINS: [PORTS.web, PORTS.preview, PORTS.legacy].map(url).join(','),
      },
      reuseExistingServer: !CI,
      timeout: 90_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'web',
      command: `npx vite --port ${PORTS.web} --strictPort`,
      cwd: 'apps/web',
      url: url(PORTS.web),
      reuseExistingServer: !CI,
      timeout: 90_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'preview',
      command: `npx vite build --logLevel warn && npx vite preview --port ${PORTS.preview} --strictPort`,
      cwd: 'apps/web',
      url: url(PORTS.preview),
      reuseExistingServer: !CI,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'legacy',
      command: `node e2e/support/static-server.mjs legacy ${PORTS.legacy}`,
      url: url(PORTS.legacy),
      reuseExistingServer: !CI,
      timeout: 30_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
