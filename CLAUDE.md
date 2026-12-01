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

`/brief` produces a status briefing without starting new work.

## Commands
- `npm test`: all tests. `npm run start:legacy` serves the old app from `legacy/`.
- Monorepo layout and scripts: see `docs/DECISIONS.md` (stack). `backend-integration` documents new scripts here.

## Rules
- Respect file ownership in the brief. Interface changes go through `docs/CONTRACTS.md` first.
- No secrets in the repo. Keep the vision API key server-side only.
- Playwright and Chromium are preinstalled. Never run `playwright install`.
