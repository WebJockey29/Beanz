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

## Recommended architecture (manager's proposal: confirm the open decisions below)

```
Phone browser (PWA, camera)  ──HTTPS──►  API server (Node)  ──►  Database (SQLite → Postgres later)
        │                                    │
        │                                    ├──► Vision LLM (Claude API): label → bean profile JSON
        │                                    └──► Prediction module (pure JS, shared with client)
```

- **Frontend:** keep vanilla JS + ES modules (no framework unless the frontend agent makes
  a case to the manager). Make it an installable mobile-first PWA. Capture images with
  `<input type="file" accept="image/*" capture="environment">`, which works on every phone,
  and optionally use a live `getUserMedia` preview.
- **Backend:** a Node API server in `server/`, using a small framework (e.g. Hono or
  Fastify) and SQLite with versioned migrations. The API key for the vision model lives
  **only** on the server.
- **AI's role:** the LLM *reads the label* (structured extraction). It does **not** guess
  the grind number directly. The grind number comes from the deterministic, testable,
  learning model in `src/model/`. Where we have no data, an LLM-supplied prior can be one
  input, but the model decides.
- **Prediction:** extend the existing hierarchical Bayesian model so it has per-machine
  `k`, a bean-feature prior (roast level, process, origin/altitude, days since roast) for
  the intercept, and feedback tags mapped to target-time and intercept adjustments.

## Open decisions for the user (manager raises these in briefings)

| # | Decision | Default if no answer |
|---|----------|----------------------|
| D1 | Hosting: where does the backend run? | Local Node server for dev. Pick a host before Phase 5. |
| D2 | Accounts: single user or multi-user with login? | Single user, plus a simple device token. Schema is ready for `user_id`. |
| D3 | Vision provider and API key | Claude API through the server, with the key in an env var. |
| D4 | Keep the no-build vanilla JS frontend? | Yes. |
| D5 | Offline support (log shots without signal)? | Phase 5 nice-to-have. |

## Phases & status board

Status values: `todo` · `in-progress` · `review` · `done` · `blocked`

| Phase | Goal | Owners | Status |
|-------|------|--------|--------|
| 0. Foundation | Agree on contracts (`docs/CONTRACTS.md`); set up the test harness (unit + API + Playwright e2e); baseline the current app | manager, backend, tester | todo |
| 1. Machines | Machine data model + config page; the model is parametrised per machine (replacing the hard-coded 1–16) | frontend, backend, model, tester | todo |
| 2. Persistence | API server + SQLite + migrations; frontend talks to the API; localStorage import | backend, frontend, tester | todo |
| 3. Bean scan | Camera capture → upload → vision extraction → editable bean profile | frontend, backend, model (prompt/schema), tester | todo |
| 4. Prediction v2 | Bean-feature priors, per-machine learning, confidence and explanation; offline evaluation harness | model, backend, tester | todo |
| 5. Feedback loop & polish | Feedback tags + notes feed the model; PWA install; accessibility; error and empty states | frontend, model, tester | todo |

## Ownership (who edits what)

| Area | Owner | Others |
|------|-------|--------|
| `index.html`, `styles.css`, `src/app.js`, `src/ui/**`, `public/**` | frontend | read only |
| `server/**`, `src/api/**` (client), DB schema & migrations, `docs/CONTRACTS.md` | backend | read only; propose changes through the manager |
| `src/model/**` (and `src/dialin.js` until it moves), `docs/MODEL.md`, LLM extraction prompt/schema | model | read only |
| `test/**`, `e2e/**`, `docs/TEST_REPORT.md` | tester | others may add unit tests next to their own code |
| `docs/PROJECT_BRIEF.md`, `docs/DECISIONS.md`, `.claude/**` | manager | read only |

A change that crosses an ownership line (e.g. an API shape change) goes into
`docs/CONTRACTS.md` first and the manager signs off on it.

## Definition of done (every task)

- `npm test` passes. E2E passes for the touched flow (the tester confirms).
- The contracts doc is updated if any interface changed.
- Small, focused commits on the working branch, with messages that explain *why*.
- No secrets in the repo. The API key is read from the environment.
