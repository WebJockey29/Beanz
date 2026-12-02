import AxeBuilder from '@axe-core/playwright';
import type { Page, Request } from '@playwright/test';
import { SCAN_VISION_MAX_BYTES } from '@beanz/shared';
import { expect, onboard, startCustomApi, test } from '../support/fixtures';
import { stubVision } from '../support/vision-stub';

/**
 * Phase 3: real bag scanning (docs/UX_DESIGN.md §5.2, CONTRACTS `/api/scan`).
 * Every test runs the real web app against a real Hono API (in-memory PGlite): mock vision by
 * default, or `VISION_MODE=claude` with the real SDK + extraction spec and a recorded upstream.
 * Only 422/429/502 (and 401) are faked with `page.route`, using the contract's error bodies.
 */

const FIXTURE = 'e2e/fixtures/bag-synthetic.jpg';

/** The `image` part of a multipart body: its declared type and bytes. */
function imagePart(req: Request): { type: string; bytes: Buffer } {
  const ct = req.headers()['content-type'] ?? '';
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(ct);
  expect(boundary, `multipart boundary in "${ct}"`).not.toBeNull();
  const body = req.postDataBuffer()!;
  const delim = Buffer.from(`--${boundary![1] ?? boundary![2]}`);
  let start = body.indexOf(delim);
  while (start !== -1) {
    const next = body.indexOf(delim, start + delim.length);
    if (next === -1) break;
    const part = body.subarray(start + delim.length + 2, next - 2); // skip CRLF after the delimiter and before the next
    const sep = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, sep).toString('latin1');
    if (/name="image"/.test(head)) return { type: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? '', bytes: part.subarray(sep + 4) };
    start = next;
  }
  throw new Error('no "image" part in the multipart body');
}

const isScan = (r: Request) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/scan';

async function pickPhoto(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer } = FIXTURE) {
  await page.getByTestId('scan-library-input').setInputFiles(file);
}

/** Error responses are expected in these tests: allow the browser's "Failed to load resource" line, nothing else. */
function allowHttpErrorLogs(errors: string[]) {
  test.info().annotations.push({ type: 'allow-console-errors', description: 'expected HTTP error statuses from /api/scan' });
  return () => expect(errors.filter((e) => !/Failed to load resource: the server responded with a status of \d{3}/.test(e))).toEqual([]);
}

async function errorBody(status: number, code: string, message: string, details?: unknown) {
  return { status, contentType: 'application/json', body: JSON.stringify({ error: { code, message, ...(details ? { details } : {}) } }) };
}

test.describe('J1 full: scan a bag with mock vision', () => {
  test('onboard → Scan → upload fixture → review flags + evidence → edit flagged field → save → recommendation; JPEG < 3.75 MiB reached /api/scan; bean saved with extracted fields', async ({ page, api }) => {
    await onboard(page);
    await page.goto('/beans/scan');
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    await expect(page.getByTestId('scan-not-ready')).toHaveCount(0);

    const scanReq = page.waitForRequest(isScan);
    await pickPhoto(page);
    await expect(page.getByTestId('scan-uploading')).toBeVisible();
    const { type, bytes } = imagePart(await scanReq);
    expect(type).toBe('image/jpeg');
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.length).toBeLessThan(SCAN_VISION_MAX_BYTES);
    // Re-encoded through the canvas (not the original file bytes): EXIF-free JFIF from Chromium.
    expect(bytes.includes(Buffer.from('Exif\0\0'))).toBe(false);

    // Review: the server's checkThis (roastLevel) is flagged with its evidence.
    await expect(page.getByRole('heading', { level: 1, name: 'Check the details' })).toBeVisible();
    await expect(page.getByTestId('bean-name')).toHaveValue('Ethiopia Yirgacheffe Konga');
    await expect(page.getByTestId('bean-roaster')).toHaveValue('Mock Roasters');
    await expect(page.locator('[data-testid^="bean-flag-"]')).toHaveCount(1);
    await expect(page.getByTestId('bean-flag-roastLevel')).toBeVisible();
    await expect(page.getByTestId('bean-evidence-roastLevel')).toContainText('Light roast');
    await expect(page.getByTestId('scan-summary')).toContainText('1 field needs a quick check');
    await expect(page.getByTestId('scan-warnings')).toContainText(/mock/i);
    // "More details" is open because the scan filled region/altitude/variety/producer.
    await expect(page.getByTestId('bean-more')).toHaveAttribute('open', '');
    await expect(page.getByTestId('bean-producer')).toHaveValue('Konga Washing Station');

    // Edit the flagged field: the flag clears.
    await page.getByTestId('bean-roast-level').selectOption('medium_light');
    await expect(page.getByTestId('bean-flag-roastLevel')).toHaveCount(0);
    await page.getByTestId('bean-save').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('toast')).toContainText("Ethiopia Yirgacheffe Konga saved. Here's your starting grind.");
    await expect(page.getByTestId('recommendation')).toBeVisible();
    await expect(page.getByTestId('recommendation')).toContainText(/\d/);

    // The bean reached the server with the extracted fields (and the edit).
    await expect
      .poll(async () => ((await (await api!.request('/api/beans')).json()) as { items: unknown[] }).items.length, { timeout: 15_000 })
      .toBe(1);
    const [bean] = ((await (await api!.request('/api/beans')).json()) as { items: Record<string, unknown>[] }).items;
    expect(bean).toMatchObject({
      name: 'Ethiopia Yirgacheffe Konga',
      roaster: 'Mock Roasters',
      origin: 'Ethiopia',
      region: 'Yirgacheffe',
      altitudeM: 1950,
      altitudeRangeM: [1800, 2100],
      variety: 'Heirloom',
      process: 'washed',
      roastLevel: 'medium_light',
      // Editing the roast level drops the label's basis (it no longer matches).
      roastLevelBasis: null,
      roastDate: '2026-11-20',
      tastingNotes: ['jasmine', 'bergamot', 'peach'],
      producer: 'Konga Washing Station',
      species: 'arabica',
      intendedUse: 'espresso',
      netWeightG: 250,
      isBlend: false,
      isDecaf: false,
      source: 'scan',
    });
    expect((bean!.extractionConfidence as Record<string, number>).roastLevel).toBe(0.55);
    // The bag for this bean is on the onboarded machine.
    const bags = ((await (await api!.request('/api/bags')).json()) as { items: { beanId: string; machineId: string | null }[] }).items;
    expect(bags.map((b) => b.beanId)).toEqual([bean!.id]);
    expect(bags[0]!.machineId).toBeTruthy();
  });

  test('VISION_MODE=claude with a recorded upstream answer: real SDK + normalise → review shows the spec\'s checkThis + evidence → save', async ({ page, context }) => {
    const { vision, state } = stubVision();
    const server = await startCustomApi({ visionMode: 'claude', anthropicApiKey: 'sk-ant-e2e-not-a-real-key' }, { vision });
    try {
      await server.attach(context);
      await onboard(page);
      await page.goto('/beans/scan');
      await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
      await pickPhoto(page);
      await expect(page.getByTestId('bean-form')).toBeVisible({ timeout: 10_000 });
      expect(state.requests).toBe(1);
      // The image went upstream as base64 JPEG with the extraction prompt.
      const content = (state.lastBody!.messages as { content: { type: string; source?: { media_type: string } }[] }[])[0]!.content;
      expect(content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/jpeg' } });

      await expect(page.getByTestId('bean-name')).toHaveValue('Kiamabara AA');
      await expect(page.getByTestId('bean-flag-variety')).toBeVisible();
      await expect(page.getByTestId('bean-flag-process')).toBeVisible();
      await expect(page.locator('[data-testid^="bean-flag-"]')).toHaveCount(2);
      await expect(page.getByTestId('bean-evidence-variety')).toContainText('SL2B / SL34?');
      await expect(page.getByTestId('bean-evidence-process')).toContainText('W-shed');
      await expect(page.getByTestId('bean-altitude')).toHaveValue('1800');
      await expect(page.getByTestId('scan-summary')).toContainText('2 fields need a quick check');

      await page.getByTestId('bean-variety').fill('SL28, SL34');
      await expect(page.getByTestId('bean-flag-variety')).toHaveCount(0);
      await page.getByTestId('bean-save').click();
      await expect(page.getByTestId('recommendation')).toBeVisible();
      await expect
        .poll(async () => ((await (await server.request('/api/beans')).json()) as { items: Record<string, unknown>[] }).items[0] ?? null, { timeout: 15_000 })
        .toMatchObject({ name: 'Kiamabara AA', variety: 'SL28, SL34', process: 'washed', origin: 'Kenya', intendedUse: 'omni', altitudeRangeM: [1700, 1900], source: 'scan' });
    } finally {
      await server.close();
    }
  });
});

test.describe('scan error states', () => {
  test('VISION_MODE=claude without a key: health scanReady:false → "not set up yet", camera disabled, manual entry primary; a forced upload gets the real 503', async ({ page, context, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    const server = await startCustomApi({ visionMode: 'claude', anthropicApiKey: undefined });
    try {
      await server.attach(context);
      const health = (await (await server.request('/api/health')).json()) as { scanReady?: boolean; visionMode: string };
      expect(health).toMatchObject({ visionMode: 'claude', scanReady: false });

      await page.goto('/beans/scan');
      await expect(page.getByTestId('scan-not-ready')).toContainText("Scanning isn't set up yet");
      await expect(page.getByTestId('scan-take-photo')).toBeDisabled();
      await expect(page.getByTestId('scan-choose-photo')).toBeDisabled();
      await expect(page.getByTestId('scan-manual')).toHaveClass(/button--primary/);

      // The hidden input still works (e.g. health raced): the server answers 503 scan_not_configured.
      const res = page.waitForResponse((r) => isScan(r.request()));
      await pickPhoto(page);
      expect((await res).status()).toBe(503);
      const err = page.getByTestId('error-state');
      await expect(err).toHaveAttribute('data-kind', 'not_set_up');
      await expect(err).not.toHaveClass(/state--error/); // neutral, not red
      await expect(err).toContainText("Scanning isn't set up yet");
      await expect(page.getByTestId('scan-retry')).toHaveCount(0);
      await page.getByTestId('scan-error-manual').click();
      await expect(page).toHaveURL(/\/beans\/new$/);
      check();
    } finally {
      await server.close();
    }
  });

  test('real 413: server SCAN_MAX_BYTES below the prepared photo → "too big" with Retake', async ({ page, context, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    const server = await startCustomApi({ scanMaxBytes: 4096 });
    try {
      await server.attach(context);
      await page.goto('/beans/scan');
      const res = page.waitForResponse((r) => isScan(r.request()));
      await pickPhoto(page);
      const r = await res;
      expect(r.status()).toBe(413);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe('payload_too_large');
      await expect(page.getByTestId('error-state')).toHaveAttribute('data-kind', 'too_large');
      await expect(page.getByTestId('error-state')).toContainText('This photo is too big to send');
      await expect(page.getByTestId('scan-error-manual')).toBeVisible();
      await page.getByTestId('scan-retake').click();
      await expect(page.getByTestId('scan-take-photo')).toBeVisible();
      check();
    } finally {
      await server.close();
    }
  });

  test('real 415: a non-image file is sent as-is and the server refuses it → "can\'t open this photo"', async ({ page, api, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    await page.goto('/beans/scan');
    const res = page.waitForResponse((r) => isScan(r.request()));
    await pickPhoto(page, { name: 'label.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('this is a text file, not a photo of a coffee bag') });
    const r = await res;
    expect(r.status()).toBe(415);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('unsupported_media_type');
    await expect(page.getByTestId('error-state')).toHaveAttribute('data-kind', 'unsupported');
    await expect(page.getByTestId('error-state')).toContainText("Beanz can't open this photo");
    await expect(page.getByTestId('scan-retake')).toBeVisible();
    await expect(page.getByTestId('scan-error-manual')).toBeVisible();
    expect(api!.calls.filter((c) => c === 'POST /api/scan')).toHaveLength(1);
    check();
  });

  test('HEIC the browser cannot decode → "can\'t open this photo" without uploading', async ({ page, api }) => {
    await page.goto('/beans/scan');
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(64)]);
    await pickPhoto(page, { name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: heic });
    await expect(page.getByTestId('error-state')).toHaveAttribute('data-kind', 'unsupported');
    expect(api!.calls.filter((c) => c === 'POST /api/scan')).toHaveLength(0);
  });

  test('422 not_a_coffee_bag → "doesn\'t look like a coffee bag" → Retake', async ({ page, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    await page.route('**/api/scan', async (r) => r.fulfill(await errorBody(422, 'not_a_coffee_bag', "This doesn't look like a coffee bag label. Take a photo of the bag's label.")));
    await page.goto('/beans/scan');
    await pickPhoto(page);
    const err = page.getByTestId('error-state');
    await expect(err).toHaveAttribute('data-kind', 'not_coffee');
    await expect(err).toContainText("That doesn't look like a coffee bag");
    await expect(page.getByTestId('scan-retry')).toHaveCount(0);
    await expect(page.getByTestId('scan-error-manual')).toBeVisible();
    await page.getByTestId('scan-retake').click();
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    check();
  });

  test('429 scan_limit_reached → "You\'ve used today\'s scans" → manual entry is the main action', async ({ page, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    await page.route('**/api/scan', async (r) =>
      r.fulfill(await errorBody(429, 'scan_limit_reached', "You've reached today's limit of 50 scans.", { limit: 50, resetsAt: '2026-12-03T00:00:00.000Z' })),
    );
    await page.goto('/beans/scan');
    await pickPhoto(page);
    const err = page.getByTestId('error-state');
    await expect(err).toHaveAttribute('data-kind', 'rate_limited');
    await expect(err).toContainText("You've used today's scans");
    await expect(page.getByTestId('scan-retry')).toHaveCount(0);
    await expect(page.getByTestId('scan-error-manual')).toHaveClass(/button--primary/);
    await page.getByTestId('scan-error-manual').click();
    await expect(page).toHaveURL(/\/beans\/new$/);
    check();
  });

  test('502 upstream_error → "label reader didn\'t answer" → Try again sends the same photo and succeeds', async ({ page, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    let first = true;
    const sizes: number[] = [];
    await page.route('**/api/scan', async (r) => {
      sizes.push(r.request().postDataBuffer()?.length ?? 0);
      if (!first) return r.fallback(); // → the real (mock-vision) API
      first = false;
      return r.fulfill(await errorBody(502, 'upstream_error', 'The label reader is busy right now. Try again in a minute.'));
    });
    await page.goto('/beans/scan');
    await pickPhoto(page);
    const err = page.getByTestId('error-state');
    await expect(err).toHaveAttribute('data-kind', 'upstream');
    await expect(err).toContainText("The label reader didn't answer");
    await expect(page.getByTestId('scan-retake')).toBeVisible();
    await expect(page.getByTestId('scan-error-manual')).toBeVisible();
    await page.getByTestId('scan-retry').click();
    await expect(page.getByTestId('bean-form')).toBeVisible();
    await expect(page.getByTestId('bean-name')).toHaveValue('Ethiopia Yirgacheffe Konga');
    expect(sizes).toHaveLength(2);
    expect(sizes[1]).toBe(sizes[0]); // the same prepared photo, not a new one
    check();
  });

  test('401 → "Enter your access code to scan" opens the access-code sheet', async ({ page, pageErrors }) => {
    const check = allowHttpErrorLogs(pageErrors);
    await page.route('**/api/scan', async (r) => r.fulfill(await errorBody(401, 'unauthorized', 'Missing or invalid access token')));
    await page.goto('/beans/scan');
    await pickPhoto(page);
    await expect(page.getByTestId('error-state')).toHaveAttribute('data-kind', 'locked');
    await page.getByTestId('scan-enter-code').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    check();
  });

  test('upload cancelled mid-flight → back to capture, no review', async ({ page, api }) => {
    api!.delayMs = 3000;
    await page.goto('/beans/scan');
    await pickPhoto(page);
    await expect(page.getByTestId('scan-uploading')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^[1-9]\d*$/);
    await page.getByTestId('scan-cancel').click();
    await expect(page.getByTestId('scan-take-photo')).toBeVisible();
    await page.waitForTimeout(3500);
    await expect(page.getByTestId('bean-form')).toHaveCount(0);
  });
});

test.describe('offline: scan later', () => {
  test('offline → Take photo, scan later → queued → online → scanned automatically → "Check details" toast → review → save', async ({ page, context, api }) => {
    await onboard(page);
    await page.goto('/beans/scan');
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    await context.setOffline(true);
    await expect(page.getByTestId('scan-offline')).toBeVisible();
    await expect(page.getByTestId('scan-take-photo')).toBeDisabled();

    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('scan-save-later').click();
    const fc = await chooser;
    expect(fc.element()).toBeTruthy();
    expect(await fc.element().getAttribute('data-testid')).toBe('scan-file-input'); // the camera input (capture=environment)
    await fc.setFiles(FIXTURE);
    await expect(page.getByTestId('toast')).toContainText('Photo saved');
    await expect(page.getByTestId('scan-queued')).toContainText('1 photo is waiting to be read');
    expect(api!.calls.filter((c) => c === 'POST /api/scan')).toHaveLength(0);

    await context.setOffline(false);
    const toast = page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' });
    await expect(toast).toBeVisible({ timeout: 15_000 });
    expect(api!.calls.filter((c) => c === 'POST /api/scan')).toHaveLength(1);
    await expect(page.getByTestId('scan-queued-ready')).toBeVisible();
    // a11y of the queued-ready capture state (only reachable with a real queue entry).
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id)).toEqual([]);
    await toast.getByTestId('toast-action').click();
    await expect(page).toHaveURL(/\/beans\/scan\?queued=/);
    await expect(page.getByTestId('bean-name')).toHaveValue('Ethiopia Yirgacheffe Konga');
    await expect(page.getByTestId('bean-flag-roastLevel')).toBeVisible();
    await page.getByTestId('bean-save').click();
    await expect(page.getByTestId('recommendation')).toBeVisible();

    // The queue entry is gone after saving.
    await page.goto('/beans/scan');
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    await expect(page.getByTestId('scan-queued-ready')).toHaveCount(0);
    await expect(page.getByTestId('scan-queued')).toHaveCount(0);
    await expect
      .poll(async () => ((await (await api!.request('/api/beans')).json()) as { items: { source: string }[] }).items.map((b) => b.source), { timeout: 15_000 })
      .toEqual(['scan']);
  });

  test('connection lost during upload → "You\'re offline" → Save photo, scan later → queued, survives a reload', async ({ page, api }) => {
    await page.goto('/beans/scan');
    await expect(page.getByTestId('scan-take-photo')).toBeEnabled();
    api!.down = true;
    await pickPhoto(page);
    await expect(page.getByTestId('error-state')).toHaveAttribute('data-kind', 'offline');
    await expect(page.getByTestId('error-state')).toContainText("You're offline");
    await page.getByTestId('scan-error-save-later').click();
    await expect(page.getByTestId('toast')).toContainText('Photo saved');
    await expect(page.getByTestId('scan-queued')).toContainText('1 photo is waiting');
    // Server back + the page reloads (app start drains the queue).
    api!.down = false;
    await page.reload();
    await expect(page.getByTestId('toast').filter({ hasText: 'Your saved bag photo has been read.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('scan-queued-ready')).toBeVisible();
    await page.getByTestId('scan-queued-open').click();
    await expect(page.getByTestId('bean-form')).toBeVisible();
  });
});
