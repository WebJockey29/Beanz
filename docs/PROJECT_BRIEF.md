# Beanz: Grind Prediction App (Project Brief)

This is the shared source of truth for every agent on the project. The **manager** owns this
file. Other agents read it before starting work and suggest changes through the manager.

## Vision

Point your phone camera at a bag of coffee beans. Beanz reads the label (roaster, origin,
process, roast level, roast date, tasting notes) and **predicts the best grind setting for
your specific grinder/machine**. After each shot you log how it went: time, yield and
feedback such as *bitter*, *sour*, *too fast*, *too slow*. Every shot makes the next
prediction better, for this bag, for similar beans and for your machine.

## Where we start from (today's code)

- A static web app with no build step: `index.html`, `styles.css`, `src/app.js`, `src/machine.js`.
- `src/dialin.js` holds a working Bayesian linear dial-in model (`t36 ≈ a − k × setting`)
  with pooled grinder sensitivity, a learned preference time and per-roast starting
  settings. It has unit tests in `test/dialin.test.js` (`npm test`, Node's built-in runner).
- It is hard-coded to the Sage/Breville Barista Express (dial 1–16).
- Data lives only in the browser's `localStorage` (`beanz.v1`). There is no backend and no AI.

**Keep what works.** The existing model is the starting point for the prediction work. We
extend it; we don't throw it away.

## Target capabilities

1. **Machine configuration.** The user adds one or more machines or grinders: name,
   brand/model, grind scale (min, max, step size, stepless or stepped, numeric or labelled),
   optional inner-burr or secondary adjustment, default dose, ratio and target time. Each
   machine learns its own sensitivity (`k`).
2. **Bean scan.** The phone camera captures the bag. A vision model extracts a structured,
   editable bean profile. The user confirms it before it's saved. Manual entry is always
   available as a fallback.
3. **Grind prediction.** Machine + bean profile + history give a recommended starting
   setting, with a confidence/range and a short "why".
4. **Shot logging & feedback.** Grind, dose, time, yield, and quick-tap feedback tags
   (bitter, sour, harsh, watery/thin, too fast, too slow, channeling, balanced/great), a
   1–5 rating and free-text notes.
5. **Learning loop.** Feedback improves (a) the next shot for this bag, (b) starting
   predictions for similar beans and (c) the machine's sensitivity model.
6. **Persistence.** The data lives server-side, so it survives across devices. The current
   localStorage data gets migrated.

## Architecture (decided: see `docs/DECISIONS.md`)

```
Phone (React PWA, camera, IndexedDB offline store + sync queue)
        │ HTTPS (JSON, typed by packages/shared)
        ▼
API (Hono, TypeScript) ──► Postgres (Neon/Supabase free; PGlite locally and in tests)
        │
        ├──► Claude API vision: label photo → bean profile JSON (key server-side only)
        └──► packages/model (also bundled into the web app for offline predictions)
```

- **The AI's role:** the LLM *reads the label* (structured extraction). It does **not** pick the
  grind number. That comes from the deterministic, testable, learning model in `packages/model`.
- **Prediction:** extends the existing hierarchical Bayesian model with per-machine `k`, a
  bean-feature prior (roast, process, altitude, days since roast) and feedback-tag updates.
- **Offline:** every write goes to IndexedDB first and is queued. The queue syncs when online
  (client-generated UUIDs; last-write-wins per record, with server timestamps).
- **Accounts later:** every table has `user_id`. The API resolves the user in one middleware.

## Owner decisions (resolved 2026-12-01)

D1 commercial-ready basics on free hosting · D2 single user now, accounts-ready ·
D3 Claude API server-side · D4 professional UX built on proven patterns (React PWA) ·
D5 offline mode required. Details are in `docs/DECISIONS.md`.

## Phases & status board

Status values: `todo` · `in-progress` · `review` · `done` · `blocked`

| Phase | Goal | Owners | Status |
|-------|------|--------|--------|
| 0. Foundation | Monorepo skeleton; contracts + DB schema; hosting plan; UX design system & flows; model ported to TS package; test harness (Vitest, API, Playwright, CI); legacy baseline | all | done |
| 1. Machines + offline store | Barista Express preset + custom machine config page; model v1.1 (realistic simulator, linear vs log-time, any grind scale); IndexedDB store + sync queue; beans/bags/shots API | frontend, backend, model, tester | done |
| 2. Go live | Workers + Neon deploy (owner signs up; no keys in chat); CI deploy workflow; code-splitting; offline-first-launch duplicate-machine fix; prod-build e2e; legacy import deprioritised | backend, frontend, tester | done (awaiting owner sign-up + first deploy) |
| 3. Bean scan | Camera capture → upload → vision extraction → editable bean profile | frontend, backend, model (prompt/schema), tester | done (live check awaits API key) |
| 4. Prediction v2 | Bean-feature priors, per-machine learning, confidence and explanation; offline evaluation harness | model, backend, tester | todo |
| 5. Feedback loop & polish | Feedback tags + notes feed the model; PWA install; accessibility; error and empty states | frontend, model, tester | todo |

## Ownership (who edits what)

| Area | Owner | Others |
|------|-------|--------|
| `apps/web/**`, `docs/UX_DESIGN.md` | frontend-ux | read only |
| `apps/api/**`, `packages/shared/**`, `scripts/**`, root `package.json`/`tsconfig*`/workspace config, DB schema & migrations, `.env.example`, `docs/CONTRACTS.md`, `docs/HOSTING.md` | backend-integration | read only; propose changes through the manager |
| `packages/model/**`, `docs/MODEL.md`, the extraction schema/prompt (`packages/model/src/extraction/`) | prediction-model | read only |
| `e2e/**`, `playwright.config.*`, `.github/workflows/**`, `docs/TEST_REPORT.md` | e2e-tester | owners write unit tests next to their own code |
| `docs/research/**` | coffee-research | read only; prediction-model turns findings into model changes |
| `docs/PROJECT_BRIEF.md`, `docs/DECISIONS.md`, `CLAUDE.md`, `.claude/**`, `legacy/**` | manager | read only |

A change that crosses an ownership line (e.g. an API shape change) goes into
`docs/CONTRACTS.md` / `packages/shared` first and the manager signs off on it.

## Definition of done (every task)

- `npm test` (all workspaces) passes, `npm run typecheck` is clean, and e2e passes for the touched flow (the tester confirms).
- The contracts doc is updated if any interface changed.
- Small, focused commits on the working branch, with messages that explain *why*.
- No secrets in the repo. The API key is read from the environment.
