# Beanz UX design

Owner: `frontend-ux`. This is the design system and flow spec for `apps/web`. The code in
`apps/web/src/styles/tokens.css` is the source of truth for token values; this file explains them.

Status: **Phase 0**. All screens exist as static implementations on mock data
(`apps/web/src/mock/data.ts`, typed with `@beanz/shared`). No IndexedDB or API wiring yet.

---

## 1. Design direction

**"Instrument panel."** Beanz is used standing at an espresso machine, often with one hand
holding a portafilter. The interface behaves like a well-made instrument: porcelain and
espresso-green ink, monochrome, quiet, with **one** crema-coloured accent reserved for the
thing that matters, the needle on the grinder's own scale.

- **The signature element is the grind scale** (`GrindScale`): the machine's actual dial drawn
  as a ruler (finest left, coarsest right), with the recommended setting as a crema needle and
  the likely range as a soft band. It appears on Brew, in onboarding, and as a live preview in the
  machine form. Everything around it stays disciplined.
- **The number is the hero.** The recommendation is a 120 px condensed numeral (Archivo at 62 %
  width), not a card with a gradient. Confidence is in words ("First guess", "Good starting
  point", "Dialled in"), never a bare percentage.
- **Structure through rules, not boxes.** Hairline rules and grouped sections (platform settings
  pattern) instead of a stack of identical cards. Cards appear only where an item is an object
  you act on (machines list, onboarding options). Radii follow hierarchy (6 / 10 / 16 / 24).
- **Deliberately avoided defaults:** cream + terracotta, dark + neon accent, ALL-CAPS eyebrows,
  gradient washes, the identical rounded-card kit, middot-joined meta strings in body copy.

Why this fits: the brief's subject is a physical machine with a dial. Showing the user's own
dial makes the prediction legible ("turn it to 5, between 4 and 6") and makes the app look like
it belongs next to the machine rather than like a generic tracker.

## 2. Information architecture & navigation

**Bottom tab bar with four destinations:** Brew · Beans · Machines · History.

Why: 3–5 top-level destinations of equal importance is the textbook case for a bottom tab bar
(Apple HIG tab bars; Material 3 navigation bar). It keeps navigation in the thumb zone for
one-handed use, shows where you are at all times, and each tab keeps its own stack. Alternatives
rejected: a hamburger/drawer hides destinations (lower discoverability); a single long scrolling
page (the legacy app) buries logging and history under the recommendation.

| Route | Screen | Notes |
|---|---|---|
| `/` | Brew (default tab) | Current bean → recommendation → log shot |
| `/beans` | Beans list | Primary action "Scan a bag", secondary "Enter details by hand" |
| `/beans/scan` | Scan flow | capture → uploading → review → save (stages in-screen) |
| `/beans/new` | Manual bean entry | Same form as scan review, empty |
| `/machines` | Machines list | Add (+ in header), choose machine in use, tap to edit |
| `/machines/new`, `/machines/:id` | Machine form | Preset picker (new only), grouped settings, delete |
| `/history` | History | Learning trend + bags and shots per machine |
| `/welcome` | First-run onboarding | Full screen, no tab bar |

Header pattern: large left-aligned title (iOS large title / Material top app bar), a back button
on pushed screens, and the sync status badge top-right on every tabbed screen.

**First-run routing (Phase 1):** when IndexedDB has no machine, `/` redirects to `/welcome`. In
Phase 0 onboarding is reached directly or from Brew's empty state.

## 3. Design tokens

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#f2f3f1` porcelain | `#101412` | page |
| `--color-surface` | `#ffffff` | `#181d1a` | inputs, chips, cards, sheet |
| `--color-sunken` | `#e7e9e6` | `#0b0e0c` | segmented track, preview well, skeleton |
| `--color-ink` | `#17201c` espresso-green ink | `#e8ece9` | text, scale ticks, trend line |
| `--color-ink-muted` | `#56615c` (5.8:1 on bg) | `#a3ada8` (8.0:1) | secondary text |
| `--color-ink-faint` | `#7a847f` (3.5:1) | `#7f8984` | minor ticks, chevrons (non-text only) |
| `--color-line` | `#d3d7d3` | `#2a322e` | hairline rules (decorative) |
| `--color-line-strong` | `#828a85` (≥3:1) | `#5f6b65` (≥3:1) | input/chip borders (WCAG 1.4.11) |
| `--color-accent` | `#b4610c` crema | `#f0a04b` | needle, range, progress, focus ring, active tab |
| `--color-accent-ink` / `-soft` | `#8a4a07` / `#f6e6d2` | `#f5b56e` / `#3a2a17` | confidence pill (5.6:1 / 7.7:1) |
| `--color-primary` / `on-primary` | ink / white | light ink / near-black | primary buttons, selected chips (inverts in dark) |
| `--color-good` / `-soft` | `#1a6b45` / `#dcefe4` | `#4cc38a` / `#15291f` | "Great" chip, "Dialled in", switch on |
| `--color-warn` / `-soft` / `-line` | `#8a5300` / `#fbefd9` / `#e0a64a` | `#f0c070` / `#2b2414` / `#9a6a1f` | low-confidence fields, offline |
| `--color-danger` / `-soft` | `#b42318` / `#fbe4e1` | `#f0705f` / `#331815` | errors, delete |

Dark mode is chosen, not inverted: surfaces step up in lightness, the accent brightens to keep
contrast, and `primary` inverts so primary buttons stay the highest-contrast element. It follows
`prefers-color-scheme`, with `data-theme="light|dark"` on `<html>` as an override hook for a
future setting. All text pairs above were measured (WCAG 2.x relative luminance) at ≥ 4.5:1;
non-text boundaries at ≥ 3:1.

### Type

One family, **Archivo Variable** (self-hosted via `@fontsource-variable/archivo`, width axis
62–125 %), so the width axis does the work a second display face would. Tabular figures throughout.

| Token | Size | Use |
|---|---|---|
| `--text-numeral` | 120 px, 62 % width, 800 | the grind number |
| `--text-2xl` | 36 px, 87.5 % width, 750 | screen titles |
| `--text-xl` | 28 px | learning headline, stepper value |
| `--text-lg` | 22 px | section titles, recipe values, empty-state titles |
| `--text-md` | 18 px | list titles, lead text |
| `--text-base` | 16 px | body, inputs (16 px avoids iOS zoom-on-focus) |
| `--text-sm` | 13 px | labels, hints, meta |
| `--text-xs` | 12 px | tab labels, badges |

Labels are sentence case (no all-caps eyebrows). Body line-height 1.5, headings 1.15.

### Spacing, radii, elevation, motion

- **Spacing:** 4 px base: 4, 8, 12, 16, 20, 24, 32, 40, 48. Page gutter 16 px; content max 560 px.
- **Radii by hierarchy:** 6 (badges, small), 10 (inputs, buttons), 16 (cards), 24 (sheet,
  viewfinder), pill (chips, sync badge).
- **Elevation:** flat by default. Only floating things get shadows: sticky action bar
  (`--shadow-bar`), bottom sheet (`--shadow-sheet`), toast (`--shadow-toast`).
- **Motion:** 120 / 200 / 320 ms, `cubic-bezier(.2,.7,.2,1)`. Motion only answers actions:
  chip check-mark grows in, sheet rises, needle glides when the recommendation changes, press
  scale 0.98. No entrance animations. `prefers-reduced-motion` disables all of it.
- **Touch:** every target ≥ 44 × 44 px; primary buttons 48 px, stepper and "Scan a bag" 56 px.

## 4. Component inventory

| Component | File | Built on | Notes |
|---|---|---|---|
| TabBar | `components/TabBar.tsx` | react-router `NavLink` | `aria-current="page"`, accent bar on active |
| ScreenHeader | `components/ScreenHeader.tsx` | – | large title, back, sync badge, action slot |
| SyncBadge | `components/SyncBadge.tsx` | – | 5 states, full sentence for screen readers |
| GrindScale | `components/GrindScale.tsx` | – | ruler, ≤ 40 ticks, majors at nice intervals, `role="img"` with full description |
| RecommendationCard | `components/RecommendationCard.tsx` | – | numeral, confidence words, range, scale, secondary burr, recipe, "why" disclosure; `aria-live="polite"` |
| ShotLogForm | `components/ShotLogForm.tsx` | – | grind stepper, dose/time/yield (decimal keypad), chips, rating, optional note, sticky Save |
| FeedbackChips | `components/FeedbackChips.tsx` | Radix ToggleGroup | multi-select, `aria-pressed`, roving arrow keys; too fast ⟷ too slow are exclusive |
| RatingInput | `components/RatingInput.tsx` | Radix RadioGroup | 1–5 segmented, word label, tap again to clear |
| Segmented | `components/Segmented.tsx` | Radix RadioGroup | stepped/stepless, history machine switch |
| Field / SelectField | `components/Field.tsx` | native input/select | label, unit suffix, hint, error (`aria-invalid` + `aria-describedby`), flag slot |
| BeanForm | `components/BeanForm.tsx` | shared `BeanCreate` schema | low-confidence flags ("Check this" + amber field) clear once edited |
| MachineForm | `components/MachineForm.tsx` | Radix Switch, shared `MachineCreate` | grouped sections, live scale preview, friendly cross-field errors |
| ConfirmDialog | `components/ConfirmDialog.tsx` | Radix Dialog | destructive confirm as bottom sheet (focus trap, Esc, scroll lock) |
| TrendChart | `components/TrendChart.tsx` | inline SVG | single series, no legend, last point labelled, hidden data table |
| EmptyState / ErrorState / Skeleton / Notice | `components/States.tsx` | – | every async view uses these |
| Toast | `lib/toast.tsx` | – | one at a time, `role="status"`, optional Undo |
| UpdatePrompt | `UpdatePrompt.tsx` | `virtual:pwa-register/react` | prompt-to-reload; never reloads mid-log |
| RecordProblem | `components/RecordProblem.tsx` | ConfirmDialog | a refused sync change on its own row: reason, Try again, Discard my change (confirmed) |
| SyncProblemsSheet | `components/SyncProblemsSheet.tsx` | Radix Dialog (lazy) | opened from the "N to fix" badge; lists every refused change with the same actions |
| InstallHint | `components/InstallHint.tsx`, `lib/install.ts` | `beforeinstallprompt` | dashed card at the bottom of Brew; "Install app" (Chromium) or Share → Add to Home Screen (iOS Safari); shown once |

## 5. Flows (screen-by-screen)

Data is real since Phase 1 round 2 (IndexedDB + sync, `apps/web/src/data/`). Review/e2e switches
that remain: `?state=loading|empty|error` on Brew, Beans, Machines, History (override the real
state); `?offline=1` and `?sync=pending|syncing|error` anywhere; `?stage=capture|uploading|review|error`
on `/beans/scan` (plus `&error=<kind>` with `stage=error`: offline, too_large, unsupported, not_coffee,
unreadable, rate_limited, upstream, not_set_up, locked, bad_photo; and `?queued=<id>` for a photo saved
for later). Since Phase 3 a real photo goes to `/api/scan` (mock vision in dev/e2e).
**`?seed=demo`** fills an *empty* device with the Phase 0 fixtures (Barista Express + Niche Zero,
3 beans, 2 bags, 8 shots, fixed ids from `src/mock/data.ts`) straight into the stores, not the
outbox, and turns network sync off for that device, so fixture ids never reach the server.

### 5.1 First run (`/welcome`)

0. Brew redirects to `/welcome` when the device has no machine (and onboarding wasn't skipped).
1. **Which grinder do you use?** Presets come from `MACHINE_PRESETS` in `@beanz/shared` (today only
   the Sage Barista Express, preselected: one tap on Continue), plus "Something else" with
   finest/coarsest fields. **Continue creates the Machine** (`machineFromPreset`) and makes it active.
2. **Now, your beans.** **Scan a bag** (primary) · Enter details by hand · "No bag handy, show a
   medium-roast guess". The camera is requested only when the person taps Scan.
3. **Start at N.** The real `predict()` first guess (no bean = medium-roast prior) with its 80 % range.
Manual entry / scan confirm save a Bean **and open a Bag on the active machine**, which becomes the
bag being brewed. Skip sets `onboardingSkipped`, so Brew shows its empty state instead of redirecting.

States: no network needed (presets are bundled). If the person picks Scan while offline, the scan
screen's offline notice takes over (5.2). Back returns a step; Skip lands on Brew's empty state.

### 5.2 Scan → review → save (`/beans/scan`)

1. **Capture.** A large viewfinder-styled button "Take a photo of the label" opens
   `<input type="file" accept="image/*" capture="environment">` (the OS camera; works on iOS and
   Android, including Home Screen apps, with no permission prompt from us). "Choose from photos"
   (no `capture`) and "Enter details by hand" sit below. No live `getUserMedia` viewfinder yet
   (optional; the OS camera is more robust on iOS PWAs). On open, `GET /api/health` → `scanReady`;
   when false (no vision key on the server) the camera buttons are disabled, a note says "Scanning
   isn't set up yet" and **Enter details by hand** becomes the primary button (`?scanReady=0` forces it).
2. **Prepare** (`lib/image.ts`, `prepareScanImage`). Decode with `createImageBitmap(…, {imageOrientation:
   'from-image'})` (EXIF orientation applied), falling back to `<img>` (Safari decodes HEIC there);
   downscale to 1600 px long edge; JPEG 0.85, then 0.72, then 1280 px until < 1.5 MB. The canvas
   re-encode strips EXIF/GPS. Only JPEG/PNG/WebP ≤ 3.75 MiB (`SCAN_VISION_MAX_BYTES`) leaves the
   phone: an undecodable HEIC shows the 415 view without uploading; any other undecodable file is
   sent as-is and the server decides.
3. **Uploading.** Through the typed client (`api.scan`, bearer token) with an XHR-backed `fetch`
   (`data/scan-upload.ts`) for real upload progress and Cancel (AbortSignal). Bar: 0–40 % is the
   upload, then "Reading the label" creeps toward 94 % until the answer. Status text is `aria-live`.
4. **Review ("Check the details").** Summary notice ("2 fields need a quick check"), then the
   editable bean form prefilled from `ScanResponse.profile`. Flags come from the server's
   `checkThis` (fields with a value and confidence < `CHECK_THRESHOLD` 0.6, `@beanz/model`); without
   it the client applies the same rule. A flagged field gets an amber border, a "Check this" pill
   (gone once edited) and, when the server sent `evidence`, a hint *Read on the label: "…"*. The
   form shows the main fields (name, roaster, roast level, roast date, origin, process); region,
   altitude, variety, producer and tasting notes sit behind **More details** (native `<details>`, open when
   it already holds values, with "N to check" when flagged). Sticky **Save bean**, plus **Retake
   photo**. The other scan extras (species, roast degree, intended use, net weight, best-before,
   blend, altitude range, roast-level basis, isDecaf with null → false) are saved as read; editing
   altitude or roast level drops the range/basis that no longer match. Save → Brew, toast "<name> saved. Here's your starting grind."
5. **Offline: save and scan later** (`data/scan-queue.ts`, own IndexedDB db `beanz-scan-queue`).
   Offline, the capture screen offers **Take photo, scan later**; an upload that fails for lack of
   connection offers **Save photo, scan later**. The compressed JPEG is queued; `ScanQueueRunner`
   (app shell) scans pending photos when the device is back online and shows a toast "Your saved
   bag photo has been read." with **Check details** → `?queued=<id>` review. The entry is removed on
   save or retake.

| Error (`lib/scan-result.ts`) | Title | Main action |
|---|---|---|
| network (status 0) | "You're offline" | Save photo, scan later · Try again |
| timeout, 500, 502, bad response | "The label reader didn't answer" | Try again · Retake |
| 400 | "Couldn't send this photo" | Retake |
| 401/403 | "Enter your access code to scan" | Enter access code (sheet) |
| 413 (also client-side > 8 MiB) | "This photo is too big to send" | Retake |
| 415 | "Beanz can't open this photo" (HEIC hint) | Retake |
| 422 `not_a_coffee_bag` | "That doesn't look like a coffee bag" | Retake |
| 422 unreadable code, or a 200 with nothing usable | "Couldn't read this label" | Retake |
| 429 `scan_limit_reached` | "You've used today's scans" | Enter details by hand |
| 501/503 `scan_not_configured` | "Scanning isn't set up yet" (neutral, not red) | Enter details by hand |

Every error view also offers "Enter details by hand". Empty fields: every field may be null;
name is the only required one.

### 5.3 Recommendation (Brew `/`)

Top to bottom: current bean bar (name, roast level, days off roast, **Change** → Beans) · "Grind"
+ numeral, with confidence words and "likely 4–6 on your Barista Express" beside it · the scale
· secondary adjustment ("Inner burr stays at 5") · recipe row (Dose / Yield / Time) · first
reason with "2 more reasons" disclosure. The whole recommendation is announced politely when it
changes. At 375 × 667 the numeral, scale and recipe are all above the fold.

Badge words come from the model's status, not confidence alone: "First guess" (or "Good
starting point" when past bags lift confidence) only before any shot of this bag is used, then
"Go finer" / "Go coarser" / "Fine-tuning" / "Dialled in"; the % confidence stays as secondary text.

States: loading (skeleton with hero block; on an empty store it also says "Checking your account
for a grinder…" until the first sync settles, so a second device never onboards again; a machine
that syncs down while on `/welcome` leaves onboarding with a toast), empty (no machine → "Set up my machine"), error
("Couldn't work out a grind", shots are safe, Try again), offline (predictions run locally from
`packages/model`, so Brew works fully; only the badge changes).

### 5.4 Log a shot (Brew, below the recommendation)

Grind stepper prefilled with the recommendation (− finer / + coarser, clamped to the scale,
"Recommended setting" hint) · Dose (prefilled), Time, Yield with `inputMode="decimal"` and the
target as placeholder · "How did it taste?" chips: Great, Sour, Bitter, Harsh, Watery / thin, Too
fast, Too slow, Channeling · Rating 1–5 (optional) · "Add a note" (collapsed) · sticky **Save
shot** above the tab bar (sticky only while the form is on screen).

Ten-second path: type time, type yield, tap one or two chips, tap Save. Errors are inline next to
the field (dose 1–40 g, time ≤ 300 s, yield ≤ 200 g) and keep the input. On save: toast "Shot
saved at grind N" with **Undo**; offline: "Shot saved on this phone. It syncs when you are back
online." The payload is a valid `ShotCreate` (tested).

### 5.5 Machines (`/machines`, `/machines/:id`, `/machines/new`)

List: one card per machine with scale summary, secondary adjustment and shot defaults; the
machine in use is marked ("In use", accent edge); others have **Use this machine**. **+** in the
header adds one.

Form (grouped settings): *Machine* (name, brand, model) · *Grind scale* (finest, coarsest, step;
Clicks (stepped) / Stepless; live ruler preview) · *Second adjustment* (switch reveals name,
lowest, highest, set to) · *Shot defaults* (dose, ratio with computed "36 g out", target time from
/ to). New machines start with a "Start from a common model" picker. Validation uses the shared
`MachineCreate` schema, mapped to plain-language errors ("Coarsest must be higher than finest").
**Delete machine** is set apart at the bottom and confirmed in a bottom sheet.

States: loading, empty ("No machines yet" → Add a machine), error, deleted-elsewhere ("This machine
was deleted"). Offline: edits save locally and queue.

**This device** (below the list, `settings-access`): the access code's state ("Saved on this
phone" / "No code saved" / "Code needed", `settings-access-status[data-state=saved|none|required]`),
**Enter code / Change code** (`settings-access-change`, opens the sheet) and **Forget code**
(`settings-access-forget`, confirmed in `settings-access-forget-dialog`). Machines created from a
preset keep `presetId` through the form (needed for the server's duplicate-machine merge).

### 5.5b Edit a bean, finish a bag (Phase 5)

- **Edit a bean** (`/beans/:id`): the pencil on each Beans row (`bean-edit-<id>`; tapping the row
  still brews it) opens the same BeanForm, prefilled, no "Check this" flags, "Save changes". The
  bean's `source` and scan confidence are kept. Saved through the outbox; machines that used it
  refresh their learned params. Unknown id → `bean-edit-missing` empty state.
- **Finish a bag:** a quiet "Bag empty? Mark it finished" link under Save shot (`brew-finish-bag`)
  → confirm sheet (`brew-finish-dialog`, primary tone) → `finishedAt` set, toast with Undo. The
  finished bag stays the machine's current bag, so Brew shows a "<bean> is finished" card
  (`brew-next-bag`) with **Scan the next bag**, **Pick from my beans** and **Another bag of the
  same** (opens a new bag of that bean). Finished bags keep their History section ("finished") and
  still feed the model.

### 5.6 History (`/history`)

Machine switcher (segmented) · **"Predictions are within ±0.7 s now"** with "Down from ±6.2 s on
your first shot" and a single-series trend of absolute prediction error per shot (the
"it's learning" moment) · then each bag on that machine with its shots, newest first: grind as a
condensed numeral, time and yield, rating, date and feedback tags.

States: loading, empty per machine ("No shots on the Niche Zero yet" → Go to Brew), error.

## 6. Offline & sync UX (D5)

- **Badge, always visible** in the header: *Saved* (quiet, no fill) · *N to sync* · *Syncing*
  (spinning icon) · *Offline · N on phone* (amber) · *N not synced* (red; Beanz retries). Each has
  a full-sentence accessible label.
- **Writes never block.** Every save succeeds locally and says so; offline copy tells people
  their data is on the phone.
- **Network-only features degrade explicitly:** scanning shows an offline notice and points to
  manual entry. Predictions run offline via `packages/model`.
- **App updates** use prompt-to-reload ("A new version of Beanz is ready. Reload"), and first
  install says "Beanz now works offline."
- Sync rejections that aren't retryable (and children whose parent never synced) are "flagged"
  **per record** (Phase 5): a red `RecordProblem` block on the shot row (History), the bean row (Beans;
  a bag's problem shows on its bean and its History section) or the machine card, with the reason,
  **Try again** (re-queue the record) and **Discard my change** (confirm sheet; takes the server copy
  back via `GET /api/<entity>/:id`, or removes a record the server never had; offline → toast, nothing
  changes). The badge becomes a red **"N to fix"** button (`data-flagged=N`) that opens a sheet listing
  all of them. The old Brew notice (`sync-flagged`) is gone.
- **Scan later, server down (Phase 5):** when a queued photo can't reach the server while the phone
  is online, the runner retries on a timer: 30 s, 60 s, 2 min, 4 min, then every 5 min. No timer while
  offline (waits for `online`), locked (401) or rate-limited; it resets once the queue is empty.
- **Access code (Phase 2, CONTRACTS §5).** Stored in `localStorage['beanz.accessToken']`; a
  one-time `/#token=…` link is saved and stripped on start (`src/lib/access.ts`). Every request sends
  `Authorization: Bearer`. On a 401 the scheduler pauses (no backoff, outbox kept), the badge turns
  into an amber **Enter code** button (`sync-status[data-phase=locked]`) and the **access code sheet**
  opens once (`access-sheet`): key mark, one-line why, a password-type field (so iOS password
  autofill offers the saved code) with **Show** (`access-show`), **Paste from clipboard**
  (`access-paste`, only where the Clipboard API exists), **Save and sync** (`access-save`, shows
  "Checking code…") and **Not now** (`access-cancel`). Pasted text is trimmed and a whole setup link
  is accepted. The code is checked before saving: `GET /api/health` (no token) separates "offline"
  from "wrong code", then `GET /api/machines` with the candidate. Errors in place
  (`access-error[data-reason=invalid|offline|server]`). Dev/test (`AUTH_MODE=dev`) never shows it.
- **Duplicate machine merge.** A pulled machine tombstone with `mergedIntoId` re-points the active
  machine, the current-bag entry and local bags/shots to the surviving machine in the same
  transaction as the pull (`repointMachine`), then the tombstone hides the duplicate.
- **Code-splitting.** Routes are lazy chunks; the typed client, zod, the sync engine, repo and
  `@beanz/model` load on demand. Entry ≈ 282 kB (92 kB gzip) vs 522 kB (163 kB gzip) before.
  All chunks are precached by the service worker and prefetched on idle.
- **Engine** (`src/data/sync-engine.ts`) implements CONTRACTS §4 exactly: outbox of ids + versions,
  parents-first ≤500 batches, version-guarded settle, pulled records skipped while the outbox holds
  the id, cursor saved in the same transaction, loop on hasMore/progress, Web Locks + in-tab
  coalescing, halve on 413, backoff on network/5xx. Runs on start, `online`, visibility, ~1 s after
  writes and every 60 s. Badge phase: offline > flagged/error > syncing > *N to sync* > Saved.

### Brew data flow (Phase 1)

Recommendation = `predict(machine, shotsOfThisBag, pastBagsOnMachine, bean, { asOf: now })` from
`@beanz/model`, recomputed from the local snapshot on every change (so it updates instantly after a
shot, offline too). The card shows setting, 80 % range, confidence word + "about N s expected ·
P % confident" (`rec-expected-time`) and the reasons; the top reason now sits above the scale so a
jump ("Last shot ran 9 s fast") is explained without scrolling. A saved shot stores grind, dose,
time, yield, tags, rating, note, inner-burr position (`secondarySetting`) and the prediction shown
(`predictedSetting`/`predictedTime`); `learnedParams` on the machine is refreshed. Undo deletes the
shot locally (tombstone). With no bag yet, the first saved shot creates an "Unlabelled beans" bag
(context bar `brew-add-beans`). Beans list: tapping a bean brews it on the active machine (reuses
its open bag or opens one). History error = |t36 of the shot − predictedTime|.

## 7. Accessibility

- Every input has a visible `<label>`; hints and errors are tied with `aria-describedby`;
  invalid fields set `aria-invalid`.
- Visible 3 px crema focus ring (`:focus-visible`); skip link; focus moves to `<main>` on route
  change; Radix gives roving focus for chips/segmented controls and a focus trap for sheets.
- Recommendation region is `aria-live="polite"`; toasts use `role="status"`; error states use
  `role="alert"`; progress uses `role="progressbar"` with values.
- Meaning is never colour-only: selected chips get a check mark, low-confidence fields get a
  text flag, the in-use machine a text badge, offline a text label.
- The grind scale and trend chart have text alternatives (description; hidden data table).
- Contrast: text ≥ 4.5:1, UI boundaries ≥ 3:1 in both themes (see §3). Touch targets ≥ 44 px.
  Inputs use 16 px text (no iOS zoom). Reduced motion respected.

## 8. Benchmark findings (ui-compare)

The UXKIN reference library was unreachable this session, so these comparisons use published
platform conventions (Apple HIG, Material 3) and widely known patterns; no specific product
screens were opened.

| Moment | Common pattern | Beanz before | Change made |
|---|---|---|---|
| Onboarding | Value-first, ≤ 3 short steps, no account, permissions asked in context, skippable | Legacy: none | 3-step flow, Skip, camera only on tap, ends on a real result (the first grind) |
| Camera scan of a label (receipt / document / label scanners) | Capture → visible processing with thumbnail → editable result with uncertain fields marked inline; retake and manual entry always available | Planned modal review | Inline amber flags + summary count instead of a modal; Retake and manual on every stage |
| Settings form | Grouped sections, inline validation next to the field, destructive action separated and confirmed | Legacy: hard-coded 1–16 | Grouped form, live preview of the scale, delete set apart + sheet confirm |
| Quick logging | Prefill from context, numeric keypads, chips over dropdowns, sticky primary action, undo instead of "are you sure" | Legacy: taste dropdown, 4 empty inputs | Prefilled grind/dose, decimal keypads, chips, sticky Save, Undo toast |
| Navigation | 3–5 equal destinations → bottom tab bar | Single long page | 4-tab bar |

## 9. ui-review findings and fixes (Phase 0)

Must fix (fixed): text/boundary contrast (input borders were 2:1, dark "Great" chip 2.2:1, dark
danger button low); the reasons list ignored `hidden` (CSS `display:grid` overrode it); on
375 × 667 the recipe was below the fold (numeral and meta now sit side by side).
Should fix (fixed): chip labels off-centre (hidden check mark kept its gap); crowded scale end
labels ("15 16"); misaligned labels in two-column forms when one field had a hint or flag;
"Saved" badge too loud for the resting state; Delete sat directly above Save.
Open (Phase 1+): see §10.

## 10. Gaps & next steps

- Phase 1 done (round 2): IndexedDB + sync engine, first-run redirect, machine CRUD, real
  predictions, History from real shots. Phase 5 added bean edit, finish a bag, per-record sync
  problems, the scan-later retry timer and the install hint. Left: edit a shot, cross-tab snapshot
  refresh (BroadcastChannel), a bag list per bean (reopen an old bag other than via Undo).
- Phase 3 round 1 done: real upload with progress/cancel, error mapping, offline save-and-scan-later,
  evidence hints, "More details", scanReady check. Left: optional live `getUserMedia` viewfinder;
  editable inputs for the other extras (species, decaf, roast degree, …) and their checkThis flags;
  (`warnings` now show in the review summary.)
- Bean detail / bag management screen (open, finish a bag) and shot edit/delete.
- Labelled (non-numeric) grind scales (`scaleLabels`) in GrindScale and the stepper.
- Settings: theme override, units. Largest text size and VoiceOver/TalkBack passes on devices.
