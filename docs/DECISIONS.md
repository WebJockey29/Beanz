# Decisions log

Newest first. Each entry records the decision, the reasoning, and who decided.

## 2026-12-04: Hosting switched to Vercel + Supabase (owner)

The owner already uses **Supabase** (for another project) and **Vercel**. Beanz will use them instead of Cloudflare + Neon:
- **Database:** Postgres on Supabase, kept separate from the owner's other project. That means a new Supabase project if the free plan has a slot, otherwise a dedicated `beanz` schema. The backend decides and documents the trade-off.
- **Hosting:** one Vercel project serves the web app and the API (Hono via a Vercel Function) from the **same address**, so no CORS or separate API URL is needed.
- The Cloudflare Workers entry stays in the code as an alternative but is no longer the documented path. The phase 2 Workers/Neon decision is superseded.
- **Outcome (backend, verified locally):** a **new Supabase project `beanz`**, not a schema. The migrations and Drizzle's migration table assume `public`, so a shared project would mix the two apps. If no free project slot is available, the fallback is a free Neon project. The app runs through Supabase's transaction pooler (port 6543, `prepare: false`, transaction-scoped advisory lock). It was tested through PgBouncer in transaction mode, including 60 concurrent writes. Migrations run from GitHub Actions over the **session pooler** (`DIRECT_DATABASE_URL`). Row-level security is on with no policies (migration 0006), so Supabase's public key can't reach the data. Vercel "Deployment Checks" make production wait for the migration.
- **Commercial note:** Vercel Hobby is non-commercial only. Move to Vercel Pro before selling.

## 2026-12-02: Scanning model (owner)

Use **Claude Opus 5.5** for label reading for now (the current default `VISION_MODEL`), to judge scan accuracy. Switch to **Haiku 5.5** later for about 10× lower cost, once a few real scans show whether it reads labels well enough. That's a one-setting change (`VISION_MODEL`), with no code changes.

## 2026-12-02: main branch, and Phase 3 before accounts exist (owner)

- `main` was created from the existing default branch. Phase 1–2 work goes in through PR WebJockey29/Beanz#2. The owner will set `main` as the default branch.
- The owner will create the hosting accounts later. Phase 3 (real bag scanning) starts now. Without an Anthropic API key in this session, live calls can't be verified. Code is tested with a mocked SDK and fixtures, and gets checked live after the owner adds `ANTHROPIC_API_KEY`.

## 2026-12-02: Phase order (owner)

Phase 2 (go live) comes before phase 3 (real bag scanning), so the owner can use the app on their phone at the machine. Legacy import stays deprioritised because the owner has no history.

## 2026-12-01: Model v1.1 adopted (manager approved)

The new Bayesian engine with a **linear** time form becomes the default prediction model. It beat the legacy model on every grinder and scenario, including the research-driven realistic simulator; for example, on the Barista Express realistic scenario mean shots to dial in fell from 2.26 to 2.09, with 89% of bags dialled in within 3 shots. **Log-time was not adopted.** It was slightly worse even when the true curve was log-shaped, so it stays available as an option. Re-evaluate both forms once real shots exist. The legacy port stays exported for comparison. Contract additions are queued for round 2: `Shot.secondarySetting`, `Bean.isDecaf`, a frozen-beans flag, and persisting `learnedParams`.

## 2026-12-01: Sync rule "deletes win" (manager approved)

A record deleted on any device stays deleted. A stale edit from another device can't bring it back. Undo must therefore happen locally, before the delete syncs. Exact replays don't re-broadcast, and a missing parent is the only retryable rejection. For a single user, last-write-wins by server arrival time is acceptable; revisit this when multi-user accounts arrive.

## 2026-12-01: Owner answers for Phase 1

- **Machine:** the owner uses a **Sage Barista Express (built-in grinder)**. This is the primary preset and the main validation target. Custom machines stay supported.
- **No historical shot data** is available. The model is validated against the improved simulator until real shots are logged. The legacy-import feature drops in priority.
- **Phase 1 includes the offline store** (IndexedDB plus sync), not just the machine config page.
- **Research network access approved:** a personal "Beanz" cloud environment allows osti.gov, pmc.ncbi.nlm.nih.gov and pages.uoregon.edu so full papers can be read.

## 2026-12-01: Research findings adopted into the Phase 1/4 model plan (manager)

From `docs/research/GRIND_SCIENCE.md` (first pass, based on abstracts):
- **No published formula maps bean attributes to a grind setting.** Beanz keeps its learn-from-your-shots approach, and bean features are used only as uncertain priors.
- **Test a log-time model** (`ln(t − δ) = α − β·setting`) against the current linear model in the evaluation. Adopt it only if the evaluation, run against a more realistic (non-linear) simulator, shows it's better.
- **Fix the simulator first** so it no longer just tests the model against its own linear assumption.
- **Feature priors:** roast level is primary, with wide uncertainty. Process, decaf and freshness priors are near zero with wide spread until our own data says otherwise.

## 2026-12-01: Phase 0 backend adjustments (manager approved)

- **Vitest 5.1.2** instead of 4.x, because 4.x fails to install under npm 10.9.9.
- **`user_id` is NOT NULL.** A user is always resolved (a fixed dev user today), so accounts arrive without a data backfill.
- **Hosting pick:** API on **Cloudflare Workers**, web on **Cloudflare Pages**, DB on **Neon** free. Render's free tier takes 30–60 s to wake up, which is unacceptable for a live scan. The Node entry stays as a fallback. A Workers entry file is a phase 2 task. Details are in `docs/HOSTING.md`.
- `npm audit` reports 4 moderate advisories, all in drizzle-kit dev tooling only (not shipped). We'll recheck them when drizzle-kit updates.

## 2026-12-01: Owner answers to open decisions D1–D5

| # | Decision | Decided by |
|---|----------|------------|
| D1 | **Commercial-ready basics on free hosting; small scale until perfected.** Build on portable, standard tech that has free tiers and a paid upgrade path. Develop and test locally first; deploy to free tiers once phase 2 works. | Owner |
| D2 | **Single user now, accounts later.** Every table carries `user_id`. The API resolves a user from the request (a fixed dev user for now), so adding real auth later doesn't need a schema rewrite. | Owner |
| D3 | **Claude API for label reading**, with the key held server-side only. | Owner |
| D4 | **Drop the no-build vanilla frontend. Build on proven UX patterns** and use the design skills (`ui-design-review:*`, `frontend-design`) for a professional design. | Owner |
| D5 | **Offline mode is required.** Shots can be logged without signal and sync later. | Owner |

## 2026-12-01: Stack (manager, following D1/D4/D5)

- **Monorepo with npm workspaces**, all in TypeScript:
  - `apps/web`: Vite + React + TypeScript, an installable **PWA** (`vite-plugin-pwa` service worker). Offline data lives in **IndexedDB**, with a sync queue that drains to the API when the phone is back online.
  - `apps/api`: **Hono**. It runs on Node locally and is portable to free serverless or container hosts. Validation uses Zod.
  - `packages/model`: the prediction model, pure TypeScript, shared by web (offline predictions) and API.
  - `packages/shared`: shared types, Zod schemas and API contract types.
- **Database:** Postgres in production (free tier on Neon or Supabase), and an embedded Postgres-compatible DB (PGlite) for local dev and tests, so there's one SQL dialect everywhere. Accessed through Drizzle ORM with versioned migrations.
- **Tests:** Vitest (unit + API), Playwright (e2e, using the preinstalled Chromium), GitHub Actions CI.
- **Hosting target (finalised in phase 2):** web on Cloudflare Pages or Vercel free; API on Render free or Cloudflare Workers; DB on Neon free. All three have paid tiers for when the app goes commercial.
- **Legacy app:** the current vanilla app moves to `legacy/` and stays runnable as a behaviour reference until the new app replaces it.

Why: these are mainstream, well-documented tools that cost nothing to start and scale without a rewrite. TypeScript and shared Zod schemas stop the app, the API and the model drifting apart, and PGlite keeps local dev and tests free of servers while matching production SQL.
