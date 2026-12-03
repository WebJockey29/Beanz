# Beanz test report

> **Update (manager, re-verified):** the queued-scan 502 retry bug is fixed (`apps/web/src/lib/backoff.ts`, `scan-queue.ts`, `scan-result.ts`), and its `test.fail()` marker was removed. Full run: e2e **232/232**, unit tests 110/17/94(+1 skipped)/78/16. **Phase 5 polish verdict: PASS.**


Owner: `e2e-tester`. Newest run first.

## 2026-12-03: CI flake in "finish a bag" (axe on a fading toast): test-side fix

- **Failure:** GitHub Actions job 143854666408 (push run, commit `ef3dd54`; the PR run of the same commit passed).
  `[phone] polish-phase5.spec.ts:226` "finish → next-bag card → …" failed twice (with retry #1) at `expectAxeClean(page, 'Brew, next-bag card')`:
  `serious color-contrast: .toast__action`.
- **Root cause (test-side race, no product defect):** the toast "<bean> marked finished" (with its Undo button) enters with the
  `rise-small` animation: 200 ms, opacity 0 → 1. axe computes contrast with the current opacity. When the steps between "toast visible"
  and the axe call run fast (as on CI), axe audits the toast mid-fade. Freezing the animation with the Web Animations API showed: 0 ms =
  hidden (skipped), **50 ms = `color-contrast` on `.toast > span, .toast__action`**, 100 ms onward = clean. At rest the toast passes.
  4× CPU throttling alone does *not* reproduce it (0/20): throttling slows the steps, so the 200 ms fade is over before axe runs.
- **Repro:** the same test with the toast fade stretched to 1.5 s (injected CSS) under 4× throttling: old helper **10/10 failed** with the
  exact CI error.
- **Fix (`e2e/web/polish-phase5.spec.ts`):** `expectAxeClean()` first awaits `animation.finished` for every finite animation on the page
  (`document.getAnimations()`, infinite ones such as spinners skipped). No sleeps, assertions unchanged: the audit runs on the settled UI.
- **Proof:** stretched-fade repro with the fix 10/10 passed; real CSS, `finish a bag` describe (2 tests) `--repeat-each 25`:
  **50/50 at 4× throttling (4 workers)** and **50/50 unthrottled (6 workers)**; full `polish-phase5.spec.ts` 13/13; `tsc -p e2e` clean.
  The repro specs were kept outside the repo.
- **Latent risk:** `e2e/a11y/a11y.spec.ts` calls axe without this settle step (sheets fade, toasts rise). It hasn't flaked, but
  the same helper should move to `e2e/support` and be used there too.

## 2026-12-02: Phase 5 polish: scan-later retry, edit a bean, finish a bag, per-record sync problems, install hint

- **Commit:** `80714d3`, plus the uncommitted e2e changes from this round: new `e2e/web/polish-phase5.spec.ts` (13 tests), 2 Phase 5
  screens added to `e2e/a11y/a11y.spec.ts`, and a race fix in `e2e/web/shell.spec.ts` (see below). No spec used `sync-flagged`; the new
  problems journey asserts it is gone.
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium.
- **Verdict: PASS with one bug (marked `test.fail()`).** Every Phase 5 journey works end to end. The one bug: a queued scan that gets a
  502 is failed at once instead of retried on the timer.

### Results by layer

| Layer | Command | Passed | Failed | Notes |
|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 | 0 | |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | |
| Unit: model / shared / api / web | `npm test` | 110 / 17 / 94 (+1 skipped) / 73 | 0 | skip = opt-in live scan test |
| Unit: legacy | 〃 | 16 | 0 | |
| Build | `npm run build` | ✓ | 0 | web 53 precache entries (869 KiB); api `dist/server.js` |
| E2E `phone`: polish-phase5 (new) | `npm run test:e2e` | 12 (+1 expected fail) | 0 | |
| E2E `phone`: a11y, new screens | 〃 | 4 | 0 | Edit bean, Edit bean (unknown id): names + axe |
| E2E everything else | 〃 | 215 | 0 | unchanged suite |
| **E2E total** | | **232** (incl. 1 `test.fail`) | **0** | 3.4 min |
| New spec, stability | `--repeat-each 3` (4 workers, then 2 workers) | 39 + 39 | 0 | no flakes |

### What the new tests cover

- **Scan later, retry with backoff** (`page.clock`, no real waiting): photo queued offline → 10 min offline = **0** attempts → online with
  `/api/scan` unreachable (connection refused) → attempt at once, then exactly at **+30 s, +60 s, +2 min, +4 min, +5 min, +5 min**
  (each checked just before and just after the due time) → offline again = timer dropped (20 min, no attempt) → online with the server up →
  read at once, toast, `scan-queued-ready` → queue empty = no more timers (30 min). Second test: server recovers between retries → the next
  timed retry reads it, "Check details" opens the review.
- **Edit a bean:** pencil `bean-edit-<id>` (the row still brews) → `/beans/:id` prefilled, no flags, "Save changes" → name, roast
  (light → dark), origin, process → toast, list updated → the server has the same id with the edits and `source: 'manual'` kept → Brew
  starts coarser. Unknown id → `bean-edit-missing` → back to Beans.
- **Finish a bag:** 3 too-fast shots at 14 → `brew-finish-bag` → dialog (Cancel keeps it) → confirm → toast → `brew-next-bag` with Scan /
  Pick / Same, no recommendation → server bag has `finishedAt`; History keeps 3 shots, "finished" → **Another bag of the same** → new open
  bag of the same bean on the same machine (server), reason "previous bag". The card's setting equals `recommend()` (apps/web glue +
  `@beanz/model`, run in Node on the server data) **with** the finished bag, which differs from a cold start and is finer than 14; survives a
  reload. Undo reopens the bag (server `finishedAt: null`); Scan/Pick navigate.
- **Per-record problems** (`/api/sync` forwarded to the real API with the chosen records taken out of the push and returned as
  `validation_error`, `retryable: false`): refused bean edit → `record-problem-<id>` on the Beans row and on `/beans/:id` with the reason,
  badge `data-flagged=1` ("1 change couldn't be saved…"), `sync-flagged` absent → badge opens `sync-problems` → Discard → confirm → the
  server copy is back (also after reload), badge cleared → a new edit refused → server fixed → **Try again** resends it → server has it.
  Refused new shot → problem on its History row; Discard removes it (server never had it, `GET /api/shots/:id` 404) and the recommendation
  returns to its earlier value. Try again while still refused → the problem comes back; after the fix → synced.
- **Install hint:** Chromium (synthetic `beforeinstallprompt`): hidden until installable → **Install app** calls `prompt()` once → gone,
  also after reload. **Not now** → never again (reload, new tab). iPhone Safari UA: Share → Add to Home Screen copy, "Got it", no install
  button; stays across a reload of the same visit, **not** shown on the next app start (new tab), dismissed for good.
- **axe** (no critical/serious, WCAG 2.2 AA tags) on: Edit bean, Edit bean missing, finish dialog, next-bag card, Beans and History with a
  record problem, sync-problems sheet, discard dialog, install hint (Chromium and iOS). **Zero** violations of those impacts.

### Bugs

| # | Owner | Severity | Where | Repro |
|---|---|---|---|---|
| 1 | `frontend-ux` | minor | `apps/web/src/data/scan-queue.ts` (`drainScanQueue`) + `lib/backoff.ts` (`scanRetryAction`) | Queue a photo offline → go online while `/api/scan` answers **502 `upstream_error`** → the photo is marked `failed` at once ("Beanz couldn't read your saved bag photo"); no timed retry, though the server recovers 30 s later. Only a network failure (status 0) starts the backoff. A real "server down" (Worker error, gateway 502/503/504, overloaded vision) arrives as 5xx, so it never gets the retry. CONTRACTS says 502 = "try again". Expected: retryable 5xx keep the photo pending and follow the 30 s → 5 min backoff. `test.fail()`: `polish-phase5.spec.ts` "server answers 502 …". |

### Test fix (not a product bug)

- `shell.spec.ts` "choosing the fixture photo runs uploading → review" failed once in the first full run (2 of 3 isolated reruns passed):
  the demo upload is so short that the uploading stage and its thumbnail could come and go between two `toBeVisible()` polls. It now
  records the rendered stages with a `MutationObserver`; 10/10 on `--repeat-each 10`, then green in the full run.

### Gaps noticed (not bugs)

- Discarding a never-synced record logs a browser 404 (`GET /api/<entity>/:id`). Expected by design; allowed in that test only.
- The install hint's real `beforeinstallprompt` (installable PWA on `preview`) and real iOS Safari are not exercised: the event is
  synthetic and iOS is a UA override on Chromium.
- The record-problem block on a **machine card** and on a **bag** (History section / bean row) is not driven end to end (bean and shot are).

## 2026-12-02: Phase 3 (real bag scanning): `/api/scan` claude/mock, extraction spec, web camera flow

- **Commit:** `64540e1`, plus the uncommitted e2e changes from this round: new `e2e/web/scan-phase3.spec.ts`, new
  `e2e/api/scan-phase3.spec.ts`, new `e2e/support/vision-stub.ts`, `startCustomApi` in `e2e/support/fixtures.ts`, 12 scan states
  added to `e2e/a11y/a11y.spec.ts`.
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium. No `ANTHROPIC_API_KEY` in this session: no real Claude call was made.
- **Verdict: PASS.** J1 now runs end to end through the real scan pipeline. No bugs found, no `test.fail()` markers.

### Results by layer

| Layer | Command | Passed | Failed | Notes |
|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 | 0 | |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | |
| Unit: model / shared / api / web | `npm test` | 110 / 17 / 94 (+1 skipped) / 56 | 0 | the skip is the opt-in live test (`scan-live.test.ts`) |
| Unit: legacy | 〃 | 16 | 0 | |
| Build | `npm run build` | ✓ | 0 | web 50 precache entries (850 KiB); api `dist/server.js` |
| E2E `phone`: scan-phase3 (new) | `npm run test:e2e` | 13 | 0 | J1 full, error states, offline queue |
| E2E `api`: scan-phase3 (new) | 〃 | 9 | 0 | daily cap, no-key server, VISION_MODE default |
| E2E `phone`: a11y, new scan states | 〃 | 24 | 0 | 12 states × (names + axe); **zero** axe violations of any impact |
| E2E everything else | 〃 | 169 | 0 | unchanged Phase 1–2 suite |
| **E2E total** | | **215** | **0** | 2.5 min, 2 workers |
| New specs, stability | `--repeat-each 3` (2 workers: both files; 4 workers: web file) | 66 + 39 | 0 | no flakes |

### What the new tests cover

- **J1 full, mock vision** (`scan-phase3` "onboard → Scan → …"): onboarding → `/beans/scan` → the fixture photo through the file input
  → uploading → review. The intercepted `POST /api/scan` multipart `image` part is `image/jpeg`, starts `FF D8 FF`, carries no EXIF
  segment (canvas re-encode) and is under `SCAN_VISION_MAX_BYTES` (3.75 MiB). Review: exactly one flag (`roastLevel`, the server's
  `checkThis`) with `bean-evidence-roastLevel` "Light roast", summary "1 field needs a quick check", the mock warning in
  `scan-warnings`, **More details** open with `bean-producer` filled. Editing roast level clears the flag → Save → Brew toast
  "… saved. Here's your starting grind." and a recommendation. Via the API: the bean has every extracted field (incl. `altitudeRangeM`,
  `producer`, `species`, `intendedUse`, `netWeightG`, `isBlend`, `isDecaf: false` from null, `source: 'scan'`, `extractionConfidence`),
  `roastLevel` is the edit and `roastLevelBasis` was dropped (edited); one bag on the onboarded machine.
- **J1 with `VISION_MODE=claude` and a recorded upstream** (`e2e/support/vision-stub.ts`): the real Anthropic SDK and the real
  `@beanz/model` spec (`normalise`) run; only `fetch` is replaced (no network). The upstream request carries the JPEG as a base64 image block;
  the review shows the spec's `checkThis` (variety, process) and their evidence, altitude as the range midpoint; the saved bean matches.
- **Error states, real server responses:** `VISION_MODE=claude` with no key → health `scanReady:false` → `scan-not-ready` notice, camera
  and library buttons disabled, manual entry primary; a forced upload gets the real **503** → neutral (not red) "Scanning isn't set up yet"
  → manual entry. Server with `SCAN_MAX_BYTES=4096` → real **413** → "This photo is too big to send" → Retake. A text file named
  `label.jpg` is sent as-is → real **415** → "Beanz can't open this photo". An undecodable HEIC fails client-side with **no upload**.
  Connection refused mid-upload → "You're offline" → `scan-error-save-later`.
- **Error states, `page.route` with the contract's bodies:** 422 `not_a_coffee_bag` (Retake, no retry), 429 `scan_limit_reached` with
  `{limit, resetsAt}` (manual entry primary, no retry), 502 `upstream_error` (Try again resends the **same** prepared photo, byte for byte,
  and the real mock scan then succeeds), 401 → `scan-enter-code` opens the access-code sheet. Cancel mid-upload returns to capture and no
  late review appears.
- **Offline scan later:** offline → `scan-save-later` opens the camera input (`capture=environment`) → "Photo saved" → `scan-queued`
  "1 photo is waiting" with **no** scan request → online → scanned once automatically → toast "Your saved bag photo has been read." →
  `scan-queued-ready` (axe-checked) → toast **Check details** → `?queued=` review with flags → Save → recommendation; the queue entry is gone
  and the server has one `source: 'scan'` bean. The "server down during upload" variant is drained on the next app start (reload).
- **Daily cap (API, real app built from env vars via `loadConfig`):** `SCAN_DAILY_LIMIT=2`: two claude-mode scans pass, the third is
  429 `scan_limit_reached` with `details {limit: 2, resetsAt: next UTC midnight}` and never reaches the model. Free failures don't count:
  400 (empty), 415 (not an image; HEIC in claude mode), 413 (> 3.75 MiB in claude mode) never reach the model; a rejected key (503) and
  overloaded-after-retry (502) are refunded. Billed failures do count: a refusal (502) and `not_a_coffee_bag` (422). `SCAN_DAILY_LIMIT=0`
  disables scanning. Unset `VISION_MODE` resolves to claude with a key and mock without.
- **Note on "the third *mock* scan":** `VISION_MODE=mock` returns the fixture before the quota is taken, so mock scans are **never** capped
  (asserted: 4 mock scans with `SCAN_DAILY_LIMIT=2` all succeed). That matches CONTRACTS ("only scans that reach the model count"), so the cap
  is tested in claude mode with the stubbed upstream.

### Live check (manual, opt-in; never run in CI)

The backend's live test reads `e2e/fixtures/bag-synthetic.jpg` through the real Claude API (a few cents). It is skipped unless both
variables are set (confirmed: `npm test -w @beanz/api -- scan-live` → 1 skipped).

```bash
LIVE_VISION=1 ANTHROPIC_API_KEY=sk-ant-… npm test -w @beanz/api -- scan-live
# optional: VISION_MODEL=<model id> to try another model
```

Then a by-hand check on a phone-size browser: put the key in `apps/api/.env` with `VISION_MODE=claude`, `npm run dev`, scan a real bag
at `http://localhost:5174/beans/scan`, and confirm the review, flags and evidence look right. Record the result here.

### Unverified until a live key exists

- The real Messages API accepting the request as sent (structured-output schema via `output_config.format`, the server-side fallback beta,
  effort `low`), real latency against the 30 s per-attempt timeout, and real token/cost figures.
- Extraction quality on real labels (photos, glare, curved bags, non-English labels); whether the 0.6 `checkThis` threshold flags the right fields.
- Real upstream failure shapes (429/529 with `retry-after`, refusals, a revoked key → 503) — only scripted here.
- Real phone cameras: iOS/Android capture input, EXIF orientation of real photos, HEIC from iPhone through Safari's `<img>` decode,
  multi-MB originals shrinking under 1.5 MB. Only Chromium with a 600×800 fixture is tested.
- The Worker runtime with `VISION_MODE=claude` (SDK on workerd, base64 of a ~1 MB image under the CPU limit).

### Gaps noticed (not bugs)

- `ScanQueueRunner` only retries on an `online` event, a queue change, or app start. If the server (not the network) was down when a photo
  was queued, the photo waits until the next of those (verified: a reload drains it). A periodic retry would help (`frontend-ux`).

## 2026-12-02: Phase 2 (go live): production build + token auth, machine merge, deletes, Worker

- **Update (manager, 2026-12-02, re-verified):** the `deleted`-rejection badge bug is fixed (`apps/web/src/data/sync-engine.ts`), delete-a-shot was added in History, and the `test.fail()` marker was removed. Full run: **e2e 169/169**, unit tests 88/17/67/37/16 all passing. **Phase 2 verdict: PASS.** Still unverified until the first real deploy: Neon, the Cloudflare runtime, deploy.yml wiring, and the iPhone token flow.
- **Commit:** `1c6a144`, plus the uncommitted e2e/CI changes from this round (`playwright.config.ts`, `e2e/support/constants.ts`,
  `e2e/support/fixtures.ts`, new `e2e/prod/token.spec.ts`, new `e2e/web/sync-phase2.spec.ts`, `.github/workflows/ci.yml`).
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium, local Postgres 16, wrangler 4.164.0 (`--local`, workerd).
- **Verdict: PASS with one minor bug (marked `test.fail()`).** Every Phase 2 journey works end to end. The new specs ran 3× on
  2 workers (30/30) and 3× on 4 workers (30/30) with no flakes.

### Results by layer

| Layer | Command | Passed | Failed | Notes |
|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 | 0 | |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | |
| Unit: model / shared / api / web | `npm test` | 88 / 17 / 67 / 35 | 0 | |
| Unit: legacy | 〃 | 16 | 0 | |
| Build | `npm run build` | ✓ | 0 | web 51 precache entries (814 KiB, lazy routes); api `dist/server.js` |
| Worker build | `npm run build:worker -w @beanz/api` | ✓ | 0 | dry run, 1218 KiB / 220 KiB gzip, no account needed |
| Worker smoke (local) | `wrangler dev --local` + Postgres 16 + `scripts/smoke.mjs` (`SMOKE_WRITE=1`) | 10/10 checks | 0 | health, 401s, CORS preflight, REST + sync, learnedParams, merge |
| E2E `prod` (new) | `npm run test:e2e` | 5 | 0 | production build ↔ token-mode API |
| E2E `phone`: sync-phase2 (new) | 〃 | 4 (+1 expected fail) | 0 | merge + deletes win |
| E2E everything else | 〃 | 159 | 0 | unchanged Phase 1 suite |
| **E2E total** | | **169** (incl. 1 `test.fail`) | **0** | 1.9 min, 2 workers |
| New specs, stability | `--repeat-each 3` (2 and 4 workers) | 30 + 30 | 0 | |
| Prod real-wire test vs the **Worker** | `wrangler dev --local --port 8789` + Postgres, `--project=prod -g "real wire" --repeat-each 3` | 3 | 0 | ad hoc: real CORS preflights, 401 → sheet → code → sync on workerd |

### What the new tests cover

- **`prod` project** (`e2e/prod/token.spec.ts`): `vite build` with `VITE_API_URL=http://localhost:8789` served by `vite preview` on :4175
  (output in `node_modules/.e2e/web-prod`, so it never races the `pwa` build). Each test gets a private token-mode API (real Hono app,
  in-memory PGlite, `AUTH_MODE=token`, CORS for :4175); the browser's cross-origin calls are routed into it.
  - `#token=` link: saved to `localStorage['beanz.accessToken']`, hash stripped, no history entry with the token; J1-lite syncs; every
    call goes to the absolute API URL and carries `Bearer <token>` (health excepted).
  - No code: the sheet opens over onboarding; the badge reads `locked` "Enter code"; J2 (fast + sour → finer) works locally; nothing reaches
    the server and the sync loop stays paused. A wrong code shows "That code doesn't match", saves nothing, sends no sync. The right code
    (pasted as the whole link with spaces) closes the sheet, drains the outbox kept while locked (machine + shot on the server, same machine id), and survives a reload.
  - J7 offline with a token: pending offline, syncs on reconnect, survives a reload.
  - Settings → This device: `saved` → Change with a wrong code keeps the old one → Forget (confirm sheet) → `none` and storage cleared →
    the next write gets 401: sheet, `locked`, `required` → entering the code from Settings syncs the queued shot.
  - Real wire: no routing, the shared `api-token` web server on :8789 (Node, `AUTH_MODE=token`). Real browser CORS preflights; the 401 is
    readable cross-origin. Also run 3× against the Worker itself under `wrangler dev --local` with Postgres (see table).
- **Duplicate-machine merge** (`e2e/web/sync-phase2.spec.ts`): A onboards and syncs. B's `/api` is cut off (connection refused, B only),
  B onboards (its own Barista Express with `presetId: sage-barista-express`), logs a shot, reconnects. The server ends with one live machine
  (A's); B's machine is a tombstone with `mergedIntoId` = A's id; B's shot and bag point at A's machine; B shows one machine, the shot in History,
  and Brew "on your Barista Express"; A pulls the shot. **A device that has synced before** and adds a second Barista Express from the preset
  picker keeps both (2 live machines, no `mergedIntoId`, survives a reload).
- **Deletes win**: A deletes a shot → B, after its next sync, no longer shows it. B edits the shot offline (rating 3 → 5) while A deletes it;
  B reconnects: its outbox empties, the shot stays gone on B, A and a fresh third device, and the server tombstone keeps A's data (rating 3).
  *How A deletes:* the web app has **no delete-shot control** yet, so the test writes what the app's own `deleteRecord` writes (tombstone + outbox
  entry in IndexedDB) and lets A's sync engine push it. B's stale edit is written the same way.

### Bug (marked `test.fail()`)

| # | Owner | Test | Repro / evidence |
|---|---|---|---|
| 5 | `frontend-ux` | `sync-phase2` "after a stale edit loses to a delete, B's badge does not report an error" | B edits a shot offline, A deletes it, B reconnects. The server rejects B's push as `deleted` (correct), the tombstone is applied (correct), but `apps/web/src/data/sync-engine.ts` (runOnce, step 4) adds **every** non-retryable rejection to `meta.flagged`, including `deleted`. B's badge turns red "1 not synced" ("Beanz will retry", which it never will) and Brew shows "1 change couldn't be saved to your account" until dismissed. CONTRACTS §4: `deleted` → remove from outbox and apply the tombstone, nothing to flag. Minor (nothing is lost), but it tells the owner something failed when the sync rule worked as designed. |

### Unverified until the first real deploy

- Neon itself (pooled endpoint, TLS + `channel_binding`, cold-start latency) and the real Cloudflare network/edge; the Worker was only run
  under `wrangler dev --local` (workerd) against a local Postgres 16 without TLS.
- Workers free-tier CPU limit (10 ms) under real traffic; `ctx.waitUntil` learnedParams refresh on the real runtime.
- `deploy.yml` (Cloudflare API calls, `wrangler secret bulk`, Pages project creation, the `CORS_ORIGINS` / `VITE_API_BASE_URL` wiring
  between the two). The deploy workflow sets `VITE_API_BASE_URL`; the e2e build uses `VITE_API_URL` (both are read by `lib/access.ts`).
- The new CI `worker-smoke` job (Postgres service + `wrangler dev --local` + smoke) was reproduced locally command for command but has not
  run on GitHub yet.
- iPhone Home Screen app: separate storage from Safari, paste sheet on first launch, clipboard permission. Only Chromium at phone size is tested here.
- HTTPS-only behaviour (secure-context APIs, mixed content) is not exercised: everything runs on http://localhost.

### Phase 3 gaps (for the plan)

- No **delete or edit shot** UI (History is read-only): the cross-device delete test has to write IndexedDB directly. Once a control exists,
  switch `deleteOnA` to it.
- The real label scan (`VISION_MODE=claude`) has no e2e yet; plan a recorded-response fixture so CI needs no API key, plus a key-guarded manual run.
- `api-token` (:8789) is one shared account; the real-wire test tolerates leftovers from earlier repeats. Fine now; if more real-wire tests
  are added, give each its own HTTP server (like `startHttpApi`) with a token config.
- No test yet for a token **rotation** while a device is mid-sync (old token → 401 mid-outbox), or for `localStorage` blocked (the in-memory fallback).

---

## 2026-12-02: Phase 1 final: bugs 1–4 fixed, J4 redesigned, flake found and fixed

- **Commit:** `7de1665` (model fix `731d068`, web fixes `7de1665`), plus the uncommitted e2e changes from this round
  (`e2e/support/fixtures.ts`, `e2e/web/journeys.spec.ts`, `e2e/web/shell.spec.ts`, `e2e/model/model.spec.ts`).
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium at `/opt/pw-browsers/chromium`.
- **Verdict: PASS. Phase 1 is verified.** No `test.fail()` markers are left. All four product bugs are fixed and the tests assert the fixed behaviour.
  Two full e2e runs gave 159/159 each. The phone project ran 3× (`--repeat-each 3`) with 330/330 passing. The journeys spec also ran 6× on 4 workers
  under extra CPU load (84/84). There were no flakes in any run.

### Results by layer

| Layer | Command | Passed | Failed | Notes |
|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 | 0 | model, shared, api, web |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | |
| Unit: `@beanz/model` | `npm test` | 88 | 0 | 7 files |
| Unit: `@beanz/shared` | 〃 | 17 | 0 | 2 files |
| Unit: `@beanz/api` | 〃 | 52 | 0 | 7 files |
| Unit: `@beanz/web` | 〃 | 26 | 0 | 4 files (new: `first-sync.test.tsx`) |
| Unit: legacy | `npm run test:legacy` | 16 | 0 | node:test |
| Build | `npm run build` | ✓ | 0 | web: 18 precache entries (795 KiB); api `dist/server.js` |
| E2E `phone`: web shell | `npm run test:e2e` | 61 | 0 | |
| E2E `phone`: journeys | 〃 | 14 | 0 | was 9 + 3 expected-fail; 2 new second-device tests and a Vite-proxy smoke test |
| E2E `phone`: accessibility | 〃 | 35 | 0 | |
| E2E `api` | 〃 | 23 | 0 | |
| E2E `pwa` | 〃 | 4 | 0 | |
| E2E `legacy` | 〃 | 5 | 0 | |
| Model behaviour | 〃 (`model`) | 17 | 0 | v1.1 §4.3 guard unchanged, exact match with the doc |
| **E2E total** | | **159** | **0** | ≈78 s wall clock, 2 workers |
| Phone stability | `--project=phone --repeat-each 3` | 330 | 0 | 3.5 min |

### Former bugs, now asserted as fixed

| # | Test | What it now asserts |
|---|---|---|
| 1 | `journeys` "a shot logged without a yield…"; `model` "…no yield still informs the next setting (at reduced weight)" | UI: the yield hint shows, a 19 s Too fast shot without a yield moves the setting finer, the badge reads **Go finer**, and the reasons no longer say "No history yet". Model: the shot is used (`shotsUsed` 1, status `fast`) and moves no further than the same shot with a weighed yield. A slow shot without a yield moves coarser. |
| 2 | `journeys` J4 "second device: opens "/"…" and "second device: /welcome open…" | See below. |
| 3 | `journeys` "(a) after one logged shot…" | First guess (`data-status=start`) → **Go finer** (`fast`) after 19 s at 4 → **Go coarser** (`slow`) after 45 s. The confidence % is still shown next to the expected time. |
| 4 | `shell` "numeral and recipe are above the fold with a bean in use" | `rec-setting` and `rec-dose` end above 667 px at 375 × 667 with a bean in use. |

### J4 redesign and the new second-device tests

- **"Over the real HTTP API" no longer uses :8787.** That server is one shared account (the `api` project writes machines there, and so do
  earlier repeats), so a new device correctly skips onboarding there now, and `onboard()` failed by design. The test now starts **its own
  HTTP server** (`startHttpApi()` in `e2e/support/fixtures.ts`): `@hono/node-server` + `createApp` on a fresh in-memory PGlite and an
  ephemeral port. The browser's `/api/*` goes over real HTTP to it (`route.fetch` → `route.fulfill`). Device A onboards and adds a uniquely
  named bean. Device B opens `/`, gets that bean on Brew, and the server ends with exactly 1 machine.
- **The Vite proxy itself** is covered by a read-only smoke test: `fetch('/api/health')` from the page through :5174 → :8787 returns 200 with `status: "ok"`.
  Being read-only, it doesn't depend on the shared server's state.
- **Second device (new):** A onboards and syncs. The private API is slowed to 1.5 s per request, which is inside the app's 6 s first-sync timeout, so the first pull can be seen. Device B opens `/`
  → "Checking your account for a grinder…" → Brew "on your Barista Express". **B never navigates to `/welcome`** (main-frame navigations and
  `history.pushState/replaceState` are recorded), shows 1 machine row, and the API still holds exactly A's machine id.
- **Second device on `/welcome` (new):** B opens `/welcome` while the pull is in flight. Onboarding shows, then leaves on its own with
  the toast "Barista Express synced from your account" and lands on Brew. The API still holds only A's machine.

### Flakiness: root cause and fix (test-side)

**Root cause: `logShot()` in `e2e/support/fixtures.ts` waited on *any* visible toast.** Toasts stay up for 6 s. Right after
`addManualBean` (toast "<bean> saved") or a previous shot, `expect(toast).toBeVisible()` passed before the new shot was written to IndexedDB.
The next step, `expectSynced()`, then saw the badge already "Saved" from the bean's sync and passed on stale state. J4 "reload keeps everything"
then read the pre-shot recommendation and compared it with the post-reload one. On a slow machine, the reload could also land before the shot's 1 s
debounced sync, so `/api/shots` could be empty. Timing-dependent, so it showed up as 1–2 J4 failures now and then, with or without the
model change.

**Repro (old helper):** the J4 flow with 4× CPU throttling (CDP `Emulation.setCPUThrottlingRate`) and the shot logged about 0.9 s after the bean
failed **9/10** (`Expected: 5, Received: 4` on the post-reload setting). With the new helper the same flow passed **10/10**. (The repro spec was kept
outside the repo.)

**Fix:**
1. `logShot()` marks the current toast element, then waits for a *new* toast element (toasts are keyed by id) whose text includes "Shot saved".
   The action has resolved by then, and its IndexedDB write and outbox count are in the snapshot, so `expectSynced()` is a real sync-complete signal.
2. Server-state checks poll the server (`expect.poll`) instead of trusting the badge.
3. Hardening in the private-API fixture: in-flight route handlers are tracked per worker, and the next test's `TRUNCATE` waits for them,
   so a late sync from a closed page can't write into the next test's server. A response for a context that closed mid-request is dropped
   quietly instead of throwing.

**Product code: no defect found.** The sync debounce (1 s), the periodic timer (60 s) and the 6 s first-sync timeout behaved as designed in every run.

### Coverage gaps (Phase 2+)

1. **Second device with the server unreachable on first launch:** the first sync fails (or takes more than 6 s), so the device onboards. Picking the
   same preset can't dedupe against a machine it hasn't pulled (the dedupe in `OnboardingScreen` only checks local data), so going by the code a
   duplicate would appear once the server is back. Not a Phase 1 requirement, and not tested or observed. It needs a decision from frontend-ux and backend-integration: a server-side dedupe, or a "this account already has a grinder" merge.
2. **Scan → `/api/scan`** is still simulated client-side, and 413/415/502 → error view is untested.
3. **J5 (`beanz.v1` import):** no endpoint or UI yet.
4. **REST beans/bags/shots HTTP contract specs** in the `api` e2e project (only machines, scan and sync are covered there).
5. **Sync edge cases in the browser:** flagged rejections, delete-wins across two devices, `hasMore` paging over 500 records, and 413 halving.
6. **`learnedParams` across devices:** a device starting from another device's learned params is not asserted in the UI.
7. **Workers deploy and Neon:** e2e runs only on Node and PGlite.
8. Carried over: WebKit/iOS not covered; the phone suite runs on the dev server, not the build; there is no keyboard-only journey or 200 % zoom check.

### How to run

```sh
npm run test:e2e                                   # all projects
npm run test:e2e -- --project=phone --repeat-each 3  # stability check
npx tsc -p e2e/tsconfig.json
```

## 2026-12-01: Phase 1 round 3: the real app (IndexedDB + sync + model v1.1)

- **Commit:** `963f0ef`, plus the uncommitted e2e changes from this round (`e2e/support/fixtures.ts`, `e2e/web/shell.spec.ts`,
  new `e2e/web/journeys.spec.ts`, `e2e/a11y/a11y.spec.ts`, `e2e/pwa/pwa.spec.ts`, `e2e/model/model.spec.ts`).
- **Environment:** Node 22.23.5, npm 10.9.9, preinstalled Chromium at `/opt/pw-browsers/chromium`.
- **Verdict: FAIL (4 product bugs, tracked as `test.fail()`).** Every layer is green otherwise. The suite exits 0, and each
  `test.fail()` turns red as soon as its bug is fixed (the signal to remove the marker). Two full e2e runs, identical, no flakes.

### Results by layer

| Layer | Command | Passed | Failed | Expected-fail (bugs) | Notes |
|---|---|---|---|---|---|
| Typecheck (workspaces) | `npm run typecheck` | 4/4 | 0 | – | model, shared, api, web |
| Typecheck (e2e) | `npx tsc -p e2e/tsconfig.json` | ✓ | 0 | – | |
| Unit: `@beanz/model` | `npm test` | 84 | 0 | – | 7 files |
| Unit: `@beanz/shared` | 〃 | 17 | 0 | – | 2 files |
| Unit: `@beanz/api` | 〃 | 52 | 0 | – | 7 files |
| Unit: `@beanz/web` | 〃 | 20 | 0 | – | 3 files |
| Unit: legacy | `npm run test:legacy` | 16 | 0 | – | node:test |
| Build | `npm run build` | ✓ | 0 | – | web: 18 precache entries; api `dist/server.js` (1.2 MB) |
| E2E `phone`: web shell | `npm run test:e2e` | 60 | 0 | 1 | fixtures via `?seed=demo`; first-run tests on an empty device |
| E2E `phone`: journeys (new) | 〃 | 9 | 0 | 3 | J1-lite, J2, J3, J4, J7 + the two screenshot issues |
| E2E `phone`: accessibility | 〃 | 35 | 0 | 0 | axe: no critical violations |
| E2E `api` | 〃 | 23 | 0 | 0 | shared HTTP server, in-memory PGlite, mock vision |
| E2E `pwa` | 〃 | 4 | 0 | 0 | now also checks IndexedDB data offline from the SW cache |
| E2E `legacy` | 〃 | 5 | 0 | 0 | |
| Model behaviour | 〃 (`model`) | 16 | 0 | 1 | legacy guard (§2) kept; new v1.1 direction/scale/edge checks and the §4.3 guard |
| **E2E total** | | **152 + 5 expected-fail** | **0** | | 157 tests, ≈80 s wall clock (bug 1 has a UI and a model test) |

**Isolation (new harness).** Every phone test gets a fresh browser context (empty IndexedDB) and a **private API**: the real Hono app
(`apps/api/src/app.ts`) on its own in-memory PGlite, reached by routing the context's `/api/*` into `app.fetch`. One PGlite per worker,
truncated before each test (fixture `api` in `e2e/support/fixtures.ts`; it can also attach to a second context, play a dead server
with `api.down = true`, and query the server directly). One J4 test also runs over the real wire (Vite proxy → :8787) with a unique bean name.

### The 28 failing specs

All were spec assumptions about mock data, not product bugs, except the fold check below: screen tests now load
the fixtures with `?seed=demo`, onboarding tests start from an empty device with the two Phase 1 presets, the
"new machine from preset" test uses the Barista Express preset, and the PWA tests seed demo data. No assertion was weakened.
The URL checks now allow the `?seed=demo` query.

### Failures (product), all tracked as `test.fail()`

| # | Severity | Owner | Test | Repro | Observed / expected |
|---|---|---|---|---|---|
| 1 | major | **prediction-model** (with frontend-ux) | `journeys` "a shot logged without a yield still moves the recommendation"; `model` "a shot with time but no yield…" | Fresh device → Barista Express → log a shot with time 19 s, chip Too fast, **yield empty** → Save | The card stays at the first guess ("No history yet…", status `start`). `normalisedShotTime()` (`packages/model/src/engine.ts:236`) returns null when `yieldG` is null, so `predict()` ignores the shot. The new form makes yield optional (legacy required it). Fix: assume dose × ratio when the yield is missing, or require yield in `ShotLogForm`. |
| 2 | major | **frontend-ux** | `journeys` J4 "a new device that opens "/" first ends up on Brew…" | Device A onboards (synced). New context, same server → open `/` | Redirected to `/welcome` before the first pull, and it stays on "Which grinder do you use?" after the machine has synced down. Continue would add a duplicate machine. Opening `/machines` first works. Fix in `BrewScreen` (wait for the first sync pull before redirecting) or `OnboardingScreen` (leave once a machine exists). |
| 3 | minor | **frontend-ux** | `journeys` "(a) after one logged shot the badge no longer says First guess" | Barista Express, a bean, log 19 s at grind 4, yield 36, Too fast + Sour | The badge still reads **First guess**. `predict()` is right (status `fast`, `shotsUsed` 1, confidence 0.37), but `confidenceWords()` (`apps/web/src/lib/format.ts:71`) labels by confidence alone (< 0.4 → "First guess"). Use status/shotsUsed for the label (e.g. "Adjusting"). |
| 4 | minor | **frontend-ux** | `shell` "numeral and recipe are above the fold with a bean in use" | `/?seed=demo` at 375 × 667 | `rec-dose` ends at ≈695 px, below the fold that UX_DESIGN §5.3 requires (bean context bar + new expected-time line). The first run without a bean still fits. |

Test-side observation (not a failure): right after a reload, the sync badge reads "Saved" for a moment before the outbox
count loads from IndexedDB. Tests wait on the server instead. frontend-ux may want a neutral first state.

### Suspected issues from the manager's screenshot

- **(a) "First guess" after one shot: CONFIRMED** (bug 3; frontend-ux). Not a model problem. A 22 s shot at 5 gives confidence 0.5, which reads "Good starting point", so whether the label changes depends on luck.
- **(b) 19 s at 4 → 1: REFUTED as a bug.** The shot is 8.5 s fast of the 27.5 s target (t36 = 19 at 36 g). The model reads ≈2.3–2.4 s/step
  (prior 3 s/step) → ≈3.5 steps → exact ≈0.6 → snapped to 1, within the ±4-step cap. Legacy gives the same 1 (exact 0.5).
  **Inner-burr advice does appear:** with a medium-roast bean in the UI, it shows right away ("Move the inner burr one step finer, then start
  again near the middle"), because exact < 0.5. Without a bean (exact 0.57), it shows after the next shot at 1 that still runs fast.
  That matches MODEL.md §3.2 and legacy. Model tests also cover the dose hint for machines without a second adjustment.
  Design question for prediction-model/frontend-ux: there is no hint when the recommendation is *at* the finest setting but not past it.

### Model guards

- Legacy (§2) guard unchanged: realistic 2.14 / 88 % / 1.59 / 1.13 / 0.43, identical to the doc.
- **v1.1 guard (new):** candidate C must stay at or below docs/MODEL.md §4.3 + 0.05 on shots→dial-in, time MAE and both setting MAEs (≤3 rate −0.02), and beat legacy A,
  on: BE realistic (**2.09**, measured 2.09), BE linear (1.97), BE noisy (2.76), BE inner-burr re-zero (2.16), stepless 0–40 realistic (2.00), and
  stepped 1–30 realistic (2.02). Every value matched the doc exactly. Runtime ≈3 s.

### Coverage gaps (Phase 2+)

1. **Scan → `/api/scan`** is still simulated client-side. The fixture photo never reaches the server, and 413/415/502 → error view is untested.
2. **J5 (`beanz.v1` import)**: no endpoint or UI yet.
3. **REST beans/bags/shots** endpoints have Vitest coverage in `apps/api`, but the `api` e2e project only covers machines, scan and sync. Add HTTP contract specs for them.
4. **Sync edge cases in the browser:** flagged rejections (`sync-flagged` / `sync-flagged-dismiss` untested end to end), delete-wins across two devices, `hasMore` paging over 500 records, and 413 halving.
5. **Multi-machine history and learning:** `learnedParams` written by one device and used as the start on another, and per-roast starts after several bags. Not yet asserted in the UI.
6. **Workers deploy and Neon:** e2e runs only on Node and PGlite.
7. Carried over: WebKit/iOS not covered; the phone suite runs on the dev server, not the build; there is no keyboard-only journey or 200 % zoom check; and the e2e tsconfig is not in root `typecheck` (CI runs it).

### How to run

```sh
npm run test:e2e                          # all projects
npm run test:e2e -- --project=phone       # phone | api | model | pwa | legacy
npx tsc -p e2e/tsconfig.json
```

The phone project needs no running API: each test brings its own in-process server. Only the `api` project and the one "real HTTP" J4 test use :8787. (Superseded 2026-12-02: the real-HTTP J4 test now starts its own server.)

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
