# Decisions log

Newest first. Each entry records the decision, the reasoning, and who decided.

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
