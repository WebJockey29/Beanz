# Beanz: working agreement for Claude Code

Beanz is being rebuilt from a Barista Express dial-in helper into a **grind-prediction app**:
scan a bag of beans with the phone camera → AI reads the label → the app predicts the best
grind setting for the user's own machine → it learns from shot feedback.

## Read first
- `docs/PROJECT_BRIEF.md`: vision, architecture, phases, status board, ownership, open decisions.
- `docs/CONTRACTS.md`: API and data contracts (once created).
- `docs/DECISIONS.md`: decisions log, including the chosen stack.

## How the main session works: act as the manager
Unless the user asks for something narrower, the main session follows the role in
`.claude/agents/manager.md`: plan the next slice, dispatch the specialists with the Agent tool,
make sure `e2e-tester` verifies each step, update the brief, and end with a briefing in the
format defined there. (Subagents can't start other subagents, so orchestration happens here.)

Specialist agents (`.claude/agents/`):
- `frontend-ux`: UI, camera scan flow, machine config page, feedback logging, mobile UX.
- `backend-integration`: API server, database, vision API wiring, contracts, the app ↔ server link.
- `prediction-model`: grind prediction algorithm, feedback learning, evaluation.
- `e2e-tester`: unit, API and Playwright end-to-end verification after every step.
- `coffee-research`: coffee and grinding science research with citations, feeding the prediction model.

`/brief` produces a status briefing without starting new work.

## Commands
npm workspaces (`packages/*`, `apps/*`), TypeScript, ESM. Run from the repo root.
- `npm install`: install everything (one root `package-lock.json`).
- `npm run dev`: runs `npm run dev` in every workspace that has one, in parallel. API: http://localhost:8787 (PGlite in `apps/api/.data/pglite`, auto-migrated, mock vision).
- `npm test`: Vitest in every workspace (`--if-present`) **and** the legacy tests (`npm run test:legacy`).
- `npm run typecheck`: `tsc --noEmit` in every workspace.
- `npm run build`: builds every workspace (API → `apps/api/dist/server.js`).
- `npm run db:migrate`: apply migrations to `DATABASE_URL`, or to PGlite when unset (stop `npm run dev` first: PGlite is single-process).
- `npm run db:generate`: after editing `apps/api/src/db/schema.ts`, writes a new SQL migration to `apps/api/drizzle/`.
- `npm run start:legacy`: serves the old app from `legacy/` on port 5173.
- Single workspace: `npm run <script> -w @beanz/api` (or `@beanz/shared`). Env vars: `.env.example` (copy to `apps/api/.env`).
- Contracts: `docs/CONTRACTS.md`. Hosting: `docs/HOSTING.md`.

## Rules
- Respect file ownership in the brief. Interface changes go through `docs/CONTRACTS.md` first.
- No secrets in the repo. Keep the vision API key server-side only.
- Playwright and Chromium are preinstalled. Never run `playwright install`.
