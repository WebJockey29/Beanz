import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { E2E_ACCESS_TOKEN, PORTS, url } from './e2e/support/constants';

/**
 * Beanz end-to-end harness (owner: e2e-tester).
 *
 * Servers (all started by Playwright, reused locally if already running):
 *   API      http://localhost:8787  in-memory PGlite, VISION_MODE=mock
 *   web dev  http://localhost:5174  Vite dev server (proxies /api to the API)
 *   preview  http://localhost:4174  `vite build` + `vite preview` (PWA: manifest + service worker)
 *   legacy   http://localhost:5173  the old vanilla app (behaviour reference)
 *   prod     http://localhost:4175  production web build with VITE_API_URL=http://localhost:8789
 *                                    (absolute, cross-origin API URL, like Pages → Worker)
 *   api-token http://localhost:8789 the API in AUTH_MODE=token (test token, in-memory PGlite)
 *
 * Locally the preinstalled Chromium at /opt/pw-browsers is used (never `playwright install`);
 * in CI, where that path doesn't exist, the browser comes from `npx playwright install chromium`.
 */
const LOCAL_CHROMIUM = '/opt/pw-browsers/chromium';
const executablePath = existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined;
const CI = !!process.env.CI;

export { PORTS };
/** The production web build lives outside the repo tree's `dist/` so it never races the `preview` build. */
const PROD_OUT = '../../node_modules/.e2e/web-prod';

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
      // Phase 2: the production build (absolute API URL, lazy routes) against a token-mode API.
      name: 'prod',
      testMatch: /e2e\/prod\/.*\.spec\.ts$/,
      use: { ...phone, baseURL: url(PORTS.prod), serviceWorkers: 'block' },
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
      name: 'api-token',
      command: 'npx tsx src/server.ts',
      cwd: 'apps/api',
      url: `${url(PORTS.apiToken)}/api/health`,
      env: {
        PORT: String(PORTS.apiToken),
        PGLITE_DATA_DIR: 'memory://',
        VISION_MODE: 'mock',
        NODE_ENV: 'test',
        AUTH_MODE: 'token',
        APP_ACCESS_TOKEN: E2E_ACCESS_TOKEN,
        CORS_ORIGINS: url(PORTS.prod),
      },
      reuseExistingServer: !CI,
      timeout: 90_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'prod',
      command:
        `npx vite build --logLevel warn --outDir ${PROD_OUT} --emptyOutDir && ` +
        `npx vite preview --port ${PORTS.prod} --strictPort --outDir ${PROD_OUT}`,
      cwd: 'apps/web',
      url: url(PORTS.prod),
      env: { VITE_API_URL: url(PORTS.apiToken) },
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
