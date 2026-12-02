# Hosting: how Beanz runs on the internet (owner runbook)

Owner: `backend-integration`. Implements D1 (free hosting with a paid upgrade path).
Part A is the step-by-step for the owner. Part B explains how it works, for the agents.

| Piece | Runs on | Cost |
|---|---|---|
| Web app (the PWA on your phone) | **Cloudflare Pages**, `https://<project>.pages.dev` | Free |
| API | **Cloudflare Workers**, `https://beanz-api.<your-subdomain>.workers.dev` | Free |
| Database | **Neon** Postgres | Free |

Every push to `main` on GitHub runs `.github/workflows/deploy.yml`: tests, then the database
update, then the API, then the web app. Until the secrets below exist it does nothing and says
"Deploy skipped" (not an error).

---

## Part A: owner runbook (about 20 minutes, once)

You never paste a key into a chat or a file in the repo. Keys go only into the Neon, Cloudflare and
GitHub websites.

### 1. Neon (the database)

1. Go to **neon.tech**, sign up (GitHub login is fine), free plan.
2. Create a project: name `beanz`, Postgres version: the default, region: the one closest to you
   (e.g. *AWS Europe (Frankfurt)*). It creates a database called `neondb`.
3. On the project dashboard click **Connect**. Make sure **Connection pooling** is **on** (the
   host name then contains `-pooler`). Copy the connection string. It looks like
   `postgresql://neondb_owner:…@ep-something-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`.
   Copy it exactly as shown (Beanz handles both `sslmode` and `channel_binding`).
4. Keep it somewhere safe (a password manager) for step 4. It contains the database password.

### 2. Cloudflare (API and web app)

1. Go to **dash.cloudflare.com**, sign up, free plan. No domain is needed.
2. In the left menu open **Compute (Workers) → Workers & Pages** once. If it asks you to pick a
   **workers.dev subdomain**, choose one (e.g. your name). The API will live at
   `https://beanz-api.<that-subdomain>.workers.dev`.
3. **Account ID:** on the Workers & Pages overview page it is shown in the right-hand column
   (also in the address bar: `dash.cloudflare.com/<account-id>/…`). Copy it.
4. **API token** (lets GitHub deploy for you): top right **profile icon → My Profile → API
   Tokens → Create Token**. Use the **Edit Cloudflare Workers** template, then:
   - **Add more** permission row: **Account · Cloudflare Pages · Edit**.
   - Account Resources: **Include · <your account>**.
   - Zone Resources: **All zones** (the template needs it; you have none, so it grants nothing).
   - Continue → **Create Token** → copy it (it is shown only once).

   The token can deploy Workers and Pages on your account only. You can delete it any time on the
   same page, which stops deploys until you make a new one.

### 3. Make the access token (keeps strangers out)

The app will be on a public address, so the API only answers requests that carry your private
access code. Make one long random code:

- Mac/Linux Terminal: `openssl rand -hex 32` (64 letters and digits), or
- a password manager's generator: 40+ characters, **letters and digits only**.

Save it in your password manager as "Beanz access token".

### 4. Add the GitHub secrets

GitHub → the Beanz repository → **Settings → Secrets and variables → Actions → New repository
secret**. Add these four (name exactly as written):

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from step 2.4 |
| `CLOUDFLARE_ACCOUNT_ID` | the account id from step 2.3 |
| `DATABASE_URL` | the Neon connection string from step 1.3 |
| `APP_ACCESS_TOKEN` | the access token from step 3 |

Optional fifth secret, for real label scanning: `ANTHROPIC_API_KEY` (step 4a). Without it the app
works, and the scan screen says "scanning isn't set up yet" and offers manual entry.

Optional repository **variables** (same page, *Variables* tab): `PAGES_PROJECT` (default
`beanz`), `EXTRA_CORS_ORIGINS` (only if you add your own domain later, e.g. `https://beanz.example.com`).

### 4a. Anthropic API key (label scanning)

1. Go to **console.anthropic.com** (the Claude Console) and sign up. Add a payment method under
   **Settings → Billing** and buy a small amount of credit (e.g. $5–10). Scans stop when the credit
   runs out; nothing is charged beyond it unless you turn on auto-reload.
2. **Settings → Limits**: set a **monthly spend limit** (e.g. $10). This is the hard ceiling.
3. **Settings → API Keys → Create Key**, name it `beanz`. Copy it (shown only once; starts `sk-ant-`).
4. GitHub → **Settings → Secrets and variables → Actions → New repository secret**: name
   `ANTHROPIC_API_KEY`, value the key. The next deploy copies it to the Worker as a secret.
5. Check: `https://beanz-api.<subdomain>.workers.dev/api/health` shows `"scanReady": true`. Scan a bag.

**Cost per scan** (rough, not yet measured live): the default model is Claude Opus 5.5 ($4 per million
input tokens, $20 per million output tokens). One scan is about 5–7k input tokens (photo ~1.5k, prompt
and schema ~4–5k) and 1–2.5k output tokens (the model's reasoning plus the JSON), so roughly
**4–8 US cents per scan**: a bag a week is well under $1/month. The Worker log prints the token counts
of every scan (`[api] scan ok: … in=… out=…`), so the real figure is easy to check. A cheaper model
can be tried with the `VISION_MODEL` variable (e.g. `claude-haiku-5-5`, around a tenth of the cost),
at some risk to accuracy on hard labels.

**Abuse guard:** each user gets at most `SCAN_DAILY_LIMIT` real scans per UTC day (default 50, set in
`apps/api/wrangler.toml`; 0 turns scanning off). Worst case at the default: about $3–4 a day, still
capped by your Console spend limit. Only someone with your access token can scan at all.

**Rotate or revoke:** delete the key in the Console (scans then answer "not set up"), create a new one,
update the GitHub secret, re-run **Actions → Deploy**.

### 5. First deploy

Push to `main`, or GitHub → **Actions → Deploy → Run workflow** (branch `main`). It takes about
5 minutes. When it is green, open the run: the **summary** shows two links:

- **App**: `https://beanz.pages.dev` (or `beanz-xyz.pages.dev` if the name was taken)
- **API**: `https://beanz-api.<subdomain>.workers.dev/api/health` should say `"status":"ok"`.

If it fails, the step name tells you what is missing: "No workers.dev subdomain" → do step 2.2;
"Migrate the database" → check `DATABASE_URL`; "Smoke test" → the access token or database.

### 6. Put it on your phone

- **iPhone (Safari):** open the App link → **Share → Add to Home Screen → Add**. Open Beanz from
  the Home Screen and paste the access token when it asks (the Home Screen app has its own storage,
  separate from Safari, so it must be entered inside the installed app).
- **Android (Chrome):** open `https://<app>/#token=<your access token>` once. The app saves the
  code and removes it from the address bar. Then **⋮ → Add to Home screen / Install app**.
- Each new device asks once. To log a device out, clear the site's data.

### 7. Everyday use and changes

- Every push to `main` redeploys automatically. Data stays in Neon; deploys never delete it.
- **Change the access token** (e.g. a phone was lost): update the `APP_ACCESS_TOKEN` secret on
  GitHub, re-run **Actions → Deploy**, enter the new code on your devices.
- **Back up**: Neon keeps 1 day of history on the free plan (restore from the Neon console,
  *Backup & Restore*). Before risky changes, create a Neon *branch* (a free instant copy).

### Free-tier limits (checked Dec 2026; confirm on the pricing pages when signing up)

| Service | Free plan | What happens at the limit | Paid tier (only if you choose) |
|---|---|---|---|
| Cloudflare Workers (API) | 100,000 requests/day, 10 ms CPU per request | Requests above the limit fail until the daily reset (00:00 UTC). **No charge.** | Workers Paid **$5/month**: 10 M requests/month, 30 s CPU |
| Cloudflare Pages (web) | Unlimited visits and bandwidth, 500 deploys/month | Further deploys wait for next month | Pages Pro $20/month (not needed) |
| Neon (database) | 0.5 GB storage, about 100 compute-hours/month, sleeps after 5 min idle (first request after sleep ~0.5–1 s slower) | The database pauses until next month. **No charge.** | Launch plan, usage-based (~$5+/month) |
| Anthropic (label scans) | Pay per scan (~4–8 cents with Opus 5.5) | Scans fail ("not set up") at your spend limit or when credit runs out | — |

Realistic single-user use (a few dozen shots and syncs a day) is far below every limit. Nothing is
charged unless you add a payment method and upgrade. What would push you to paid: many users
(Workers 100k/day), the 10 ms CPU limit if the learning step gets heavy after thousands of shots
(watch for "Exceeded CPU" in the Worker's logs; fix is Workers Paid), or > 0.5 GB of data
(that's hundreds of thousands of shots, or stored label photos, which would go to R2 instead).

---

## Part B: how it works (for agents)

### Files

| File | Role |
|---|---|
| `apps/api/src/worker.ts` | Workers entry: `createWorker(connect)` → per-request `createApp(deps)` |
| `apps/api/src/db/postgres.ts` | postgres.js + Drizzle; shared by Node, `db:migrate` and the Worker; strips libpq-only URL params |
| `apps/api/wrangler.toml` | Worker name `beanz-api`, `nodejs_compat`, vars (`AUTH_MODE=token`, `VISION_MODE=claude`, `SCAN_DAILY_LIMIT`, `CORS_ORIGINS`) |
| `apps/api/src/vision/` | Claude vision client (`claude.ts`, official SDK), EXIF stripping, daily scan quota |
| `apps/api/.dev.vars.example` | Local `wrangler dev` vars (copy to `.dev.vars`, gitignored) |
| `apps/api/scripts/smoke.mjs` | Smoke test of a running API (read-only by default; `SMOKE_WRITE=1` for local DBs) |
| `.github/workflows/deploy.yml` | Deploy pipeline (this runbook's step 5) |

### Database driver on Workers

- **postgres.js over TCP** (`postgres@3.4.7`, its `workerd` build uses `cloudflare:sockets`;
  needs `nodejs_compat`). Same driver as the Node entry and `db:migrate`, so one code path. It
  supports the interactive transactions and `pg_advisory_xact_lock` that `/api/sync` and REST
  writes rely on (Neon's HTTP driver does not, so `neon-http` is out). Neon's WebSocket `Pool`
  (`@neondatabase/serverless`) would also work but can't be tested locally without Neon's
  WebSocket proxy; postgres.js was verified end-to-end here (below).
- **One connection per request** (`max: 1`): Workers forbid reusing a socket across requests.
  Neon's pooled endpoint (PgBouncer, transaction mode) makes that cheap; `prepare: false` keeps
  it PgBouncer-safe. Cloudflare **Hyperdrive** (pooling + lower latency) can be added later by
  binding it and passing `env.HYPERDRIVE.connectionString` instead of `DATABASE_URL`.
- Neon's connection string carries `channel_binding=require`, which postgres.js would forward to
  the server as a startup parameter (Postgres rejects it: verified). `normalizeDatabaseUrl()`
  drops it; TLS comes from `sslmode=require` (workerd verifies the certificate).
- **learnedParams refresh** runs after the response via `ctx.waitUntil` (`AppDeps.background`);
  the connection closes only after it finishes. On Node/tests it is still awaited inline.
  Contract unchanged: the refreshed machine reaches clients on their next pull.
- Config is parsed once per isolate. Misconfiguration (missing `DATABASE_URL`, short token,
  `AUTH_MODE=dev` without `ALLOW_DEV_AUTH=1`) fails closed with a generic 500; the log names the
  variable, never its value.

### Web → API: absolute URL + CORS (not a same-origin proxy)

The Pages build sets `VITE_API_BASE_URL=https://beanz-api.<sub>.workers.dev` (the web app
already reads it in `apps/web/src/data/store.tsx`). The Worker allows exactly the Pages origin
(`CORS_ORIGINS`, set by the deploy workflow from the Pages project's subdomain).

Why: it needs no custom domain (Worker routes on the same host need a zone; `*.pages.dev`
can't have them), no extra hop, and no Pages Function, which would add a second billed
invocation per API call. Auth is a Bearer header, not a cookie, so there are no third-party-cookie
or CSRF issues. Cost: browsers send a CORS preflight for requests with `Authorization`; it is
cached (`Access-Control-Max-Age: 7200`, Chrome caps at 2 h, Safari less), and it is answered
without touching the database. With a custom domain later, route `app.example.com/api/*` to the
Worker and build with an empty `VITE_API_BASE_URL` to go same-origin.

The service worker never caches the API: it only precaches the app shell (no `runtimeCaching`),
the API is cross-origin, and `navigateFallbackDenylist` already excludes `/api/`.

### Migrations against Neon

`DATABASE_URL='<neon url>' npm run db:migrate` (CI does this before deploying the Worker). Uses
the same URL as the Worker (pooled is fine: each migration runs in one transaction). Idempotent:
re-running applies nothing. Verified with a Neon-format URL (`?sslmode=require&channel_binding=require`)
against Postgres 16 over TLS. Migrations are forward-only and additive, so the old Worker keeps
working during the minute between migrate and deploy.

### Verify locally (what was run for phase 2)

```sh
# A real Postgres on localhost (here: Postgres 16 with a TLS cert from a throwaway local CA)
DATABASE_URL='postgresql://beanz:…@localhost:5432/beanz?sslmode=require&channel_binding=require' npm run db:migrate
cp apps/api/.dev.vars.example apps/api/.dev.vars   # fill DATABASE_URL + APP_ACCESS_TOKEN
NODE_EXTRA_CA_CERTS=/path/to/local-ca.crt npm run dev:worker -w @beanz/api   # wrangler dev --local
SMOKE_URL=http://localhost:8788 SMOKE_TOKEN=… SMOKE_WRITE=1 SMOKE_ORIGIN=http://localhost:5174 node apps/api/scripts/smoke.mjs
npm run build:worker -w @beanz/api                 # wrangler deploy --dry-run → dist/worker (~220 KB gzip)
```

Not verifiable here: Neon itself, the real Cloudflare network, CPU-time accounting (10 ms on
free; measured locally: app construction 0.16 ms/request, `learnMachine` over 400 shots 3.6 ms),
and the deploy workflow's Cloudflare API calls.

### Environment variables

| Variable | API (Worker) | API (Node, local) | Web build | Notes |
|---|---|---|---|---|
| `DATABASE_URL` | **secret**, required | optional (PGlite when unset) | – | Neon pooled string |
| `APP_ACCESS_TOKEN` | **secret**, required | only with `AUTH_MODE=token` | – | ≥ 32 chars |
| `AUTH_MODE` | `token` (wrangler.toml) | `dev` | – | Worker refuses `dev` unless `ALLOW_DEV_AUTH=1` (local only) |
| `ANTHROPIC_API_KEY` | **secret**, optional (no key → scan 503 `scan_not_configured`) | optional | – | Never sent to the browser, never logged |
| `VISION_MODE` | `claude` (wrangler.toml) | unset → `claude` with a key, else `mock`; e2e forces `mock` | – | |
| `VISION_MODEL` | default `claude-opus-5-5` | same | – | Any Claude model id with vision + structured outputs |
| `VISION_EFFORT` | default `low` | same | – | `low`/`medium`/`high` reasoning effort |
| `VISION_TIMEOUT_MS` | default 30000 | same | – | Per attempt; one retry |
| `SCAN_DAILY_LIMIT` | `50` (wrangler.toml) | default 50 | – | Real scans per user per UTC day |
| `CORS_ORIGINS` | set by the deploy workflow (Pages origin + `EXTRA_CORS_ORIGINS`) | localhost | – | |
| `SCAN_MAX_BYTES` | 8 MiB (wrangler.toml) | optional | – | |
| `PORT`, `PGLITE_DATA_DIR`, `MIGRATE_ON_START` | ignored | Node only | – | |
| `VITE_API_BASE_URL` | – | – | Worker URL (set by the workflow) | Empty = same origin (dev proxy) |

### Label scanning on Workers

- **Official SDK** (`@anthropic-ai/sdk` 1.10.0): it supports Cloudflare Workers (fetch only). Verified
  here under `wrangler dev --local` (workerd): with a fake key the real API answered 401 and the route
  mapped it to 503 `scan_not_configured`, the key absent from the log. The SDK roughly doubles the
  bundle (`build:worker`: ~416 KB gzip, free limit 3 MB).
- The deploy workflow already passes `ANTHROPIC_API_KEY` into the Worker's secrets when the GitHub
  secret exists; nothing else to switch on.
- Timeout 30 s per attempt and one SDK retry (429/5xx/529 overloaded/timeouts, backoff honouring
  `retry-after`): worst case ~65 s. Waiting on fetch doesn't count against Workers' CPU limit.
- No image codecs on Workers: HEIC is rejected (the web app always sends JPEG), and EXIF is stripped
  at byte level without decoding.

### Fallback and upgrade path

- If Workers limits ever bite: `npm run build` → `node apps/api/dist/server.js` runs unchanged on
  Render, Fly.io or any container host (set `AUTH_MODE=token` + `APP_ACCESS_TOKEN` there too).
- **Accounts:** add an auth mode that verifies a session/JWT from the same `Authorization` header
  (CONTRACTS.md §5); no schema change.
- **Image storage** (if scans are kept): Cloudflare R2 (10 GB free, no egress fees).
- Everything is standard Postgres + a portable Hono app, so moving to AWS/GCP/Fly later is a
  driver/entry-point change, not a rewrite.
