# Beanz test report

Owner: `e2e-tester`. Newest run first.

## 2026-12-01: Phase 0 harness + verification (round 3, final)

- **Commit:** `c95e83f`, plus the uncommitted harness from this round (`e2e/**`, `playwright.config.ts`,
  `.github/workflows/ci.yml`, root `package.json` script `test:e2e`, and devDeps `@playwright/test@1.63.0` and `@axe-core/playwright@4.14.0`).
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium at `/opt/pw-browsers/chromium` (build 1243).
- **Update (manager, re-verified):** the toast Undo defect is **fixed** (`apps/web/src/lib/toast.tsx`, with a regression test in `apps/web/test/toast.test.tsx`). The `test.fail()` marker was removed, and the full e2e run is now **133/133 passing**, with web unit tests at 11/11. **Phase 0 verdict: PASS.**
- **Verdict: FAIL.** One minor product defect is open (toast Undo, below). Everything else passed. The defect
  is tracked as an expected failure (`test.fail()`), so `npm run test:e2e` exits 0 and CI stays green. The
  test turns red as soon as the bug is fixed, which is the signal to remove the marker.

### Results by layer

| Layer | Command | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 workspaces | 0 | 0 | model, shared, api, web clean |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | 0 | specs + `playwright.config.ts` (runs in CI) |
| Unit: `@beanz/model` | `npm test` | 48 | 0 | 0 | 4 files |
| Unit: `@beanz/shared` | `npm test` | 9 | 0 | 0 | 1 file |
| Unit: `@beanz/api` | `npm test` | 27 | 0 | 0 | 4 files |
| Unit: `@beanz/web` | `npm test` | 9 | 0 | 0 | 1 file |
| Unit: legacy | `npm run test:legacy` | 16 | 0 | 0 | node:test |
| Build | `npm run build` | ✓ | 0 | 0 | web: 18 precache entries, `sw.js` generated; api: `dist/server.js` |
| E2E `phone`: web shell | `npm run test:e2e` | 57 | 0 (+1 expected-fail) | 0 | Vite dev server, Pixel 7 profile at 375 × 667 |
| E2E `phone`: accessibility | 〃 | 35 | 0 | 0 | accessible names on 17 screens/states; axe: **0 violations** (WCAG 2.0/2.1/2.2 A/AA), light and dark |
| E2E `api`: HTTP contract | 〃 | 23 | 0 | 0 | real server, in-memory PGlite, `VISION_MODE=mock`; responses parsed with the `@beanz/shared` Zod schemas |
| E2E `pwa` | 〃 | 4 | 0 | 0 | `vite build` + `vite preview`: manifest, icons, SW registers + controls, offline shell, no console errors |
| E2E `legacy` | 〃 | 5 | 0 | 0 | legacy app regression baseline |
| Model behaviour | 〃 (`model` project) | 8 | 0 | 0 | direction checks + simulator vs the MODEL.md baseline |
| **E2E total** | | **132 + 1 expected-fail** | **0** | **0** | 133 tests, ~60 s wall clock (including server start-up and the web build) |

Flakiness: the full e2e suite ran 4 times this round. The last 2 runs were on the final specs, both green,
with no retries (`retries: 0` locally). No flaky tests observed.

### Failures (product)

| # | Severity | Owner | Where | Repro | Observed |
|---|---|---|---|---|---|
| 1 | minor | **frontend-ux** | `apps/web/src/lib/toast.tsx` (toast action `onClick`) | `/` → type a time → **Save shot** → tap **Undo** on the toast | Expected the "Shot removed" toast (`BrewScreen` calls `toast.show({ message: 'Shot removed' })` in `onAction`). Instead no toast appears: `onClick` runs `toast.onAction?.()` and then `setToast(null)` in the same batch, so the new toast is cleared. Fix: clear first and then run the action, or only clear if the action didn't show a new toast. Test: `e2e/web/shell.spec.ts`, "Undo on the save toast confirms with 'Shot removed'" (currently `test.fail()`). Screenshot: `/tmp/claude-0/-home-user-Beanz/1ca5e01c-64fd-5e97-a6a2-ee1c49e55af9/scratchpad/e2e/toast-undo-swallowed.png` |

Test-side issues found and fixed this round (not product bugs):
- Radix's hidden native `<input aria-hidden>` mirrors were counted in the accessible-name check; they are now excluded.
- Playwright JSON-encodes a string `data` value, which made the "malformed JSON" requests valid JSON. The tests now send raw bytes. The API answers `invalid_json` correctly (confirmed with curl).
- The build emits 2 `theme-color` metas (light and dark), so the assertion is now ≥ 1.
- The legacy app has no favicon. The e2e static server answers `/favicon.ico` with 204 so the browser's automatic 404 doesn't count as a console error.

### Model baseline (`npm run eval -w @beanz/model`, seed 1, 200 users × 6 bags × 10 shots, 0.7 s)

| scenario | shots→dial-in mean | median | p90 | ≤3 shots | time MAE obs | setting MAE 1st | setting MAE 2–4 | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| realistic (default) | 2.14 | 2.0 | 4.0 | 88% | 1.59 | 1.13 | 0.54 | 0.43 |
| clean | 1.89 | 2.0 | 3.0 | 95% | 0.54 | 1.12 | 0.41 | 0.34 |
| noisy | 2.79 | 2.0 | 6.0 | 73% | 3.19 | 1.23 | 0.84 | 0.65 |
| wide k | 2.43 | 2.0 | 4.0 | 83% | 1.71 | 1.13 | 0.56 | 0.44 |
| 1st bag (no history) | 2.33 | 2.0 | 4.0 | 82% | 1.78 | 1.39 | 0.61 | 0.45 |
| bags 2–3 | 2.13 | 2.0 | 4.0 | 88% | 1.54 | 1.08 | 0.53 | 0.43 |
| bags 4+ | 2.08 | 2.0 | 3.1 | 90% | 1.56 | 1.08 | 0.53 | 0.42 |
| ablation: history off | 2.46 | 2.0 | 4.0 | 81% | 1.69 | 1.37 | 0.64 | 0.48 |

This matches `docs/MODEL.md` §2 except for one cell: history-off "setting MAE 2–4" prints 0.64 here and
0.63 in the doc (rounding; prediction-model may want to refresh the doc). `e2e/model/model.spec.ts` checks five metrics
(dial-in mean, ≤3 rate, time MAE, first-shot MAE, MAE 2+) for realistic, noisy and wide-k. Each must be no worse than the
baseline + 0.05. It also checks that history beats no history, that bags 4+ beat bag 1, and that within-bag learning
roughly halves the setting error after the first shot. Direction checks: fast → finer, slow → coarser,
balanced in the window → hold, two fast shots in a row keep moving finer, light < medium < dark start, clamp to 1–16.

### What is covered (Phase 0)

- **Web shell (mock data):** all 4 tabs load directly and through the tab bar (`aria-current`, a single current tab),
  back/forward, the unknown-route fallback, and focus moving to `<main>` on navigation. On Brew: numeral, confidence, recipe above
  the fold at 375 × 667, and the "why" disclosure. Shot form: stepper, chips (`aria-pressed`, too fast ⟷ too slow exclusive),
  rating select and clear, inline validation, save toast and reset. `?state=loading|empty|error` on all 4 tabs, with retry.
  `?sync=pending|syncing|error`, `?offline=1` and real `context.setOffline` on the sync badge. Scan `?stage=capture|uploading|review|error`,
  scan offline, low-confidence flags that match the summary count and clear when edited, the fixture photo through the file
  input → uploading → review, and review → Save → Brew. Manual bean entry with the required name. The machines list (in use / use
  this machine), the prefilled edit form, the secondary switch, stepless, cross-field validation, preset → add, the delete
  sheet (cancel and confirm), and the deleted-machine state. History: chart, bags, shots, and the empty state per machine.
  Onboarding: 3 steps, back, the custom scale, skip, and scan. No horizontal overflow on 10 routes. Touch targets ≥ 44 px on the tab bar, stepper,
  chips and Save. Every test fails on any `console.error` or uncaught page error.
- **API:** health; machines create/get/list/patch/delete/404/409 and the server-generated id; the error shape
  `{ error: { code, message, details? } }` for `validation_error` (missing, cross-field, after-merge, unknown key,
  out of range, bad id), `invalid_json` and `not_found`; CORS preflight from the web origin; scan with the JPEG fixture (200 mock,
  confidence keys = profile keys), not multipart → 415, missing or empty image → 400, magic-byte mismatch → 415; sync push of a whole
  tree, pull with server timestamps, REST visibility, cursor pull of a later REST write, tombstones, idempotent replay,
  per-record `validation_error` and `missing_reference`, bad cursor, bad JSON, and > 500 records → 413.

### Coverage gaps (add in Phase 1+)

1. **No UI ↔ API integration yet.** The web app runs only on mock data, so J1–J7 from the role file can't run.
   Next: when IndexedDB and the API land, add J2 (fast + sour → finer), J3 (stepless 0–40 scale), J4 (reload / new
   context persistence), J7 (offline log → pending → sync) and J5 (`beanz.v1` import, once
   `/api/import/localstorage` exists).
2. **Scan upload is simulated client-side.** The fixture goes through the file input, but nothing reaches `/api/scan`.
   Phase 3 needs a UI test that asserts the multipart request, the 413/415/502 → error view, and the downscaled size
   (≤ 1600 px).
3. **Planned endpoints:** REST beans/bags/shots, `GET /api/predict`, `POST /api/import/localstorage` (add API specs when they are built).
   Untested even now: sync `hasMore` paging (> 500 rows pulled) and scan 413 (needs a small `SCAN_MAX_BYTES` server instance).
4. **Browsers:** Chromium only (Pixel 7 profile). iOS Safari/WebKit is the likely real target and isn't covered;
   consider a WebKit project in CI when a runner has the browser.
5. **The phone project runs against the Vite dev server.** The production build is covered only by the 4 PWA tests. Consider running
   the full shell suite against `vite preview` in CI as well.
6. **a11y:** axe is clean, but it covers dark mode on Brew only, has no keyboard-only journey (roving focus in chips and segmented controls, focus trap in the
   delete sheet), and no 200 % text-zoom or reflow check.
7. **Typecheck wiring:** the e2e `tsconfig` isn't part of root `npm run typecheck` (root scripts belong to backend-integration).
   CI runs it as a separate step; consider adding it to the root script.
8. **`npm run start:legacy`** uses `npx --yes serve` (a network download). The e2e suite uses its own static server
   (`e2e/support/static-server.mjs`) to stay offline-safe.

### How to run

```sh
npm run test:e2e                         # all projects; starts API (:8787), web dev (:5174), preview (:4174), legacy (:5173)
npm run test:e2e -- --project=phone      # one project: phone | api | model | pwa | legacy
npx tsc -p e2e/tsconfig.json             # typecheck the specs
```

Locally, Playwright reuses a server that is already running on those ports. Stop `npm run dev` first if it uses a persistent
PGlite directory, because the API specs expect `VISION_MODE=mock` (they share whatever DB the server has, and they use fresh UUIDs).
CI (`.github/workflows/ci.yml`) runs `npm ci`, typecheck, unit tests, build, the model eval, `npx playwright install --with-deps chromium` and the e2e
suite, and uploads `playwright-report/` and `test-results/` on failure.
