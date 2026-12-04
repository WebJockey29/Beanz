# Hosting: how Beanz runs on the internet (owner runbook)

Owner: `backend-integration`. Implements D1 (free hosting with a paid upgrade path) and the
2026-12-04 decision (Vercel + Supabase). Part A is the step-by-step for the owner. Part B explains
how it works, for the agents.

| Piece | Runs on | Address | Cost |
|---|---|---|---|
| Web app (the PWA on your phone) **and** the API | **Vercel**, one project | `https://<project>.vercel.app` (API under `/api`) | Free (Hobby plan: personal, non-commercial use only) |
| Database | **Supabase** Postgres, its own project `beanz` | – | Free |

Every push to `main` on GitHub does two things on its own:
- **Vercel** builds and publishes the new version (its GitHub integration). Pull requests get
  their own preview address.
- **GitHub Actions** (`.github/workflows/migrate.yml`) runs the tests, then updates the database
  tables. Until you add its secret (step 4) it does nothing and says "Migrations skipped" (not an error).

---

## Part A: owner runbook (about 20 minutes, once)

You never paste a key or password into a chat or a file in the repo. They go only into the
Supabase, Vercel and GitHub websites, and your password manager.

Do the steps **in this order**: the database tables must exist before the first Vercel deploy.

### 1. Supabase: a new project just for Beanz

Beanz gets its **own Supabase project**, so it can never touch your other project's data, and
pausing, upgrading or deleting one never affects the other.

1. Go to **supabase.com/dashboard** and sign in. Use the organization you already have.
2. **New project**:
   - **Name:** `beanz`
   - **Database password:** click **Generate a password**, then copy it into your password manager
     as "Beanz database password". (If you type your own, use **letters and digits only**: symbols
     such as `@ # / ?` would need escaping inside the connection string.)
   - **Region:** the one closest to you, e.g. **Central EU (Frankfurt)** or **West EU (London)**.
     Note it: step 5 matches the Vercel region to it.
   - If the form shows **Security options**: **untick "Enable Data API"** (Beanz doesn't use it,
     see step 2) and leave any "automatic RLS" option ticked.
   - **Create new project.** It takes about two minutes.

   **"You've reached the limit of free projects"?** The free plan allows **2 active projects**
   (as far as we know: supabase.com/pricing couldn't be checked from here, so confirm it there).
   Your choices, best first: pause a project you don't use (Project Settings → General → Pause), or
   put Beanz on a free **Neon** project instead (neon.tech; the code supports it unchanged: use its
   *pooled* string for `DATABASE_URL` and its *direct* string for `DIRECT_DATABASE_URL`), or upgrade
   the Supabase organization. Don't put Beanz into a schema of your other project; Part B explains why.

3. **Copy the two connection strings.** In the project, click **Connect** (top of the page) →
   **Connection String** tab → Type **URI**. You need two of the strings shown:

   | Name on the page | Port | Looks like | Goes into |
   |---|---|---|---|
   | **Transaction pooler** | **6543** | `postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:6543/postgres` | Vercel `DATABASE_URL` (step 5) |
   | **Session pooler** | **5432** | the same, but ending `…pooler.supabase.com:5432/postgres` | GitHub `DIRECT_DATABASE_URL` (step 4) |

   In both, replace `[YOUR-PASSWORD]` (brackets included) with the database password. Save both
   in your password manager. Don't use the **Direct connection** string (`db.<ref>.supabase.co`):
   on the free plan it only works over IPv6, which GitHub's servers don't have. You don't need to
   add `?sslmode=require`: Beanz always encrypts connections to Supabase.

### 2. Keep the database private (Data API off)

Supabase normally also publishes your tables on a public web API (the "Data API"), protected only
by row-level security. Beanz talks to the database directly and never uses it.

1. **Project Settings → Data API**: switch the Data API **off** (if you unticked it in step 1.2 it
   is already off).
2. Nothing else to do: Beanz's first database update also turns on **row-level security** on every
   Beanz table with no access rules, so even if the Data API were on, the public "anon" key could
   read or change nothing. In **Table Editor** the Beanz tables show "RLS enabled" after step 4.

### 3. Make the access token (keeps strangers out)

The app will be on a public address, so the API only answers requests that carry your private
access code. Make one long random code:

- Mac/Linux Terminal: `openssl rand -hex 32` (64 letters and digits), or
- a password manager's generator: 40+ characters, **letters and digits only**.

Save it in your password manager as "Beanz access token".

### 4. GitHub: the migration secret, then create the tables

1. GitHub → the Beanz repository → **Settings → Secrets and variables → Actions → New repository
   secret**. Name `DIRECT_DATABASE_URL`, value: the **Session pooler** string (port 5432) from step 1.3.
2. **Actions → Migrate database → Run workflow** (branch `main`). After about 3 minutes it is
   green and the run's summary says "Supabase schema is up to date". The tables now exist.

   If you added Cloudflare or Neon secrets for the old plan (`CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL`, `APP_ACCESS_TOKEN`, `ANTHROPIC_API_KEY`), delete them
   here: nothing uses them any more.

### 5. Vercel: import the repository

1. Go to **vercel.com/new** (sign in with GitHub). Under **Import Git Repository** pick **Beanz**.
   If it isn't listed, click **Adjust GitHub App Permissions** and give Vercel access to that one repository.
2. On the **Configure Project** page:
   - **Project Name:** `beanz` (the address becomes `beanz.vercel.app`, or `beanz-<something>.vercel.app` if taken).
   - **Framework Preset:** **Other**.
   - **Root Directory:** leave it as `./` (the whole repository, **not** `apps/web`).
   - **Build and Output Settings:** leave everything as it is. The repository's `vercel.json`
     already sets the install command (`npm ci`) and the build command (`npm run build:vercel`),
     and the build produces its own output folder, so there is no Output Directory to fill in.
   - **Environment Variables:** add these (name exactly as written):

     | Name | Value | Notes |
     |---|---|---|
     | `DATABASE_URL` | the **Transaction pooler** string (port **6543**) from step 1.3 | |
     | `APP_ACCESS_TOKEN` | the access token from step 3 | |
     | `AUTH_MODE` | `token` | |
     | `VISION_MODE` | `claude` | real label reading |
     | `ANTHROPIC_API_KEY` | your Claude API key (step 7) | optional at first: without it the scan screen says "scanning isn't set up yet" and offers manual entry |
     | `SCAN_DAILY_LIMIT` | `50` | real scans per day (cost guard); `0` turns scanning off |
     | `VERCEL_FUNCTION_REGION` | see the table below | only if your Supabase region is **not** Frankfurt |

     `DIRECT_DATABASE_URL` does **not** go into Vercel; it lives only in GitHub (step 4).

   - **Deploy.** The first build takes 2–3 minutes.
3. **Make the variables production-only.** Project → **Settings → Environment Variables**. For each
   variable above, open **⋯ → Edit**, untick **Preview** and **Development**, keep **Production**,
   and tick **Sensitive** for `DATABASE_URL`, `APP_ACCESS_TOKEN` and `ANTHROPIC_API_KEY`. Why: a
   preview (the version built for a pull request) must never write to your real data or run new code
   against tables that haven't been updated yet. Previews still show the app; their API simply
   answers "Server is not configured".
4. **Settings → Git → Production Branch:** `main`.
5. **Region:** the API runs next to the database. The build uses **Frankfurt (`fra1`)** unless you
   set `VERCEL_FUNCTION_REGION`:

   | Supabase region | `VERCEL_FUNCTION_REGION` |
   |---|---|
   | Central EU (Frankfurt), `eu-central-1` | `fra1` (default, no variable needed) |
   | West EU (London), `eu-west-2` | `lhr1` |
   | West EU (Ireland), `eu-west-1` | `dub1` |
   | West EU (Paris), `eu-west-3` | `cdg1` |
   | East US (N. Virginia), `us-east-1` | `iad1` |
   | West US (N. California), `us-west-1` | `sfo1` |
   | Southeast Asia (Sydney), `ap-southeast-2` | `syd1` |

   Changing it (or any variable) takes effect on the next deploy: **Deployments → ⋯ → Redeploy**.
6. **Wait for the database update before going live (recommended).** Project → **Settings →
   Deployment Checks** → add the GitHub check **Migrate database**. Vercel then builds each new
   version straight away but only switches your address to it after GitHub has updated the tables.
   (We couldn't open Vercel's settings from here to confirm the exact menu name; if your plan or
   dashboard doesn't offer it, skip it: Beanz's database updates are written so the old version
   keeps working while they run, see Part B.)

### 6. Check it works

- Open `https://<your-project>.vercel.app/api/health`. It should show `"status":"ok"`,
  `"db":"postgres"`, and `"scanReady":true` once the Claude key is in.
- Optional, from a computer with the repository: `SMOKE_TOKEN=<access token> node apps/api/scripts/smoke.mjs https://<your-project>.vercel.app`
  checks the app, a deep link, the service worker and the access code (read-only, safe on your real data).

If something's wrong: "Server is not configured" → a variable is missing or misspelled in Vercel
(or it was added after the deploy: **Redeploy**); `"Database unavailable"` → check `DATABASE_URL`
(port 6543, password filled in) or the Supabase project is paused (step 8); a red **Migrate
database** run → check `DIRECT_DATABASE_URL` (port 5432).

### 7. Claude API key (label scanning)

1. Go to **console.anthropic.com** (the Claude Console) and sign up. Add a payment method under
   **Settings → Billing** and buy a small amount of credit (e.g. $5–10). Scans stop when the credit
   runs out; nothing is charged beyond it unless you turn on auto-reload.
2. **Settings → Limits**: set a **monthly spend limit** (e.g. $10). This is the hard ceiling.
3. **Settings → API Keys → Create Key**, name it `beanz`. Copy it (shown only once; starts `sk-ant-`).
4. Vercel → Project → **Settings → Environment Variables**: add `ANTHROPIC_API_KEY` (Production,
   Sensitive), then **Deployments → ⋯ → Redeploy**.
5. Check: `/api/health` shows `"scanReady": true`. Scan a bag.

**Cost per scan** (rough, not yet measured live): the default model is Claude Opus 5.5 ($4 per million
input tokens, $20 per million output tokens). One scan is about 5–7k input tokens and 1–2.5k output
tokens, so roughly **4–8 US cents per scan**: a bag a week is well under $1/month. Vercel's function
log (Project → **Logs**) prints the token counts of every scan (`[api] scan ok: … in=… out=…`). A
cheaper model can be tried with the `VISION_MODEL` variable (e.g. `claude-haiku-5-5`, around a tenth
of the cost), at some risk to accuracy on hard labels.

**Abuse guard:** each user gets at most `SCAN_DAILY_LIMIT` real scans per UTC day. Worst case at 50:
about $3–4 a day, still capped by your Console spend limit. Only someone with your access token can scan.

**Rotate or revoke:** delete the key in the Console (scans then answer "not set up"), create a new
one, update the Vercel variable, Redeploy.

### 8. Put it on your phone

- **iPhone (Safari):** open the app address → **Share → Add to Home Screen → Add**. Open Beanz from
  the Home Screen and paste the access token when it asks (the Home Screen app has its own storage,
  separate from Safari, so it must be entered inside the installed app).
- **Android (Chrome):** open `https://<your-project>.vercel.app/#token=<your access token>` once. The
  app saves the code and removes it from the address bar (the part after `#` is never sent to a
  server). Then **⋮ → Add to Home screen / Install app**.
- Each new device asks once. To log a device out, clear the site's data.

### 9. Everyday use and changes

- Every push to `main` redeploys automatically; data stays in Supabase, deploys never delete it.
- **Change the access token** (e.g. a phone was lost): change `APP_ACCESS_TOKEN` in Vercel →
  Redeploy → enter the new code on your devices.
- **Supabase pauses a free project after about a week without any use.** The app keeps working
  offline on your phone; syncing and scanning wait. Open the Supabase dashboard and click
  **Restore/Resume project** (a few minutes); nothing is lost. Using Beanz every few days keeps it awake.
- **Backups:** the free plan doesn't give you restorable backups. Now and then (and before big
  changes) save a copy from a computer with Postgres tools installed:
  `pg_dump "<session pooler string>" --schema=public --no-owner -f beanz-backup.sql`.

### Free-tier limits (from what we know in Dec 2026; the pricing pages couldn't be opened from here, so confirm on vercel.com/pricing and supabase.com/pricing)

| Service | Free plan | What happens at the limit | Paid tier (only if you choose) |
|---|---|---|---|
| Vercel Hobby (app + API) | **Personal, non-commercial use only.** Generous monthly allowances for function calls, function time and data transfer, far above one person's use | Vercel pauses the project until the next month; you're never charged on Hobby | **Pro, about $20 per user per month. Required as soon as Beanz is used commercially** (selling it, ads, a business using it) |
| Supabase Free (database) | 2 active projects, 500 MB database, pauses after ~7 days without use, no restorable backups | Database goes read-only / project pauses; no charge | Pro, about $25/month per organization (no pausing, daily backups, 8 GB) |
| Anthropic (label scans) | Pay per scan (~4–8 cents with Opus 5.5) | Scans fail ("not set up") at your spend limit or when credit runs out | – |

**Commercial plans:** you plan to commercialise Beanz. Vercel's Hobby plan forbids commercial use,
so move the Vercel project to **Pro** before Beanz earns money or is offered to customers. Supabase
Free has no such rule, but the pausing and missing backups make **Pro** the sensible choice once
other people's data is in it. Nothing in the code changes for either upgrade.

---

## Part B: how it works (for agents)

### Files

| File | Role |
|---|---|
| `vercel.json` | Vercel project config: framework none, `installCommand: npm ci`, `buildCommand: npm run build:vercel` |
| `apps/api/build-vercel.mjs` | Writes `.vercel/output` (Build Output API v3): `static/` = `apps/web/dist`, `functions/api.func/` = esbuild bundle of `src/vercel.ts`, `config.json` = routes |
| `apps/api/vercel/routes.mjs` | The routes that ship, plus `resolveRoute()` used by the local preview and the tests |
| `apps/api/src/vercel.ts` | Function entry: `createVercelHandler()` (web `Request → Response`) wrapped as a Node `(req, res)` listener |
| `apps/api/src/worker.ts` | Shared per-request core `createWorker(connect)` (+ the Cloudflare Workers default export, alternative host) |
| `apps/api/src/db/postgres.ts` | postgres.js + Drizzle; `prepare: false`; strips libpq-only params; forces `sslmode=require` for Supabase hosts |
| `apps/api/src/db/migrate.ts` | `npm run db:migrate`: `DIRECT_DATABASE_URL`, else `DATABASE_URL`, else PGlite |
| `apps/api/scripts/serve-vercel.mjs` | `npm run preview:vercel -w @beanz/api`: serves `.vercel/output` locally on one origin |
| `apps/api/scripts/smoke.mjs` | Smoke test of a running deployment: `node apps/api/scripts/smoke.mjs <base URL>` |
| `.github/workflows/migrate.yml` | Push to `main`: typecheck, tests, `db:migrate` (Supabase session pooler) |
| `.github/workflows/ci.yml` job `vercel-smoke` | Builds the Vercel output and smoke-tests it against Postgres 16 behind PgBouncer (transaction mode) |
| `apps/api/wrangler.toml`, `.dev.vars.example` | Cloudflare Workers alternative (not deployed; CI only checks it builds) |

### One project, one origin

Vercel serves the static web build and the API function from the same address, so production
needs no `VITE_API_URL` and no CORS (the CORS middleware stays for dev and the Workers alternative).

**Why the Build Output API instead of a zero-config `api/` folder:** Vercel's zero-config Node
builder transpiles `api/*.ts` file by file and keeps our extensionless ESM imports and the
workspace packages' TypeScript sources unbundled. Verified with `vercel build` (CLI 66.5.0, run
locally without an account): the emitted function fails to load with `ERR_MODULE_NOT_FOUND`. So
the build command bundles the API with esbuild itself and writes `.vercel/output`, which Vercel
deploys as-is (its static builder detects `.vercel/output/config.json` after the build command;
also verified with `vercel build`). `vercel dev` doesn't support that mode; use `preview:vercel`.

**Routes** (`apps/api/vercel/routes.mjs`, in order):
1. `/assets/*` gets `cache-control: immutable` (hashed files); `sw.js`, `workbox-*.js`,
   `index.html`, the manifest get `max-age=0, must-revalidate`, so app updates reach phones.
2. `^/api(/.*)?$` → the function, **before** static files, so nothing can shadow the API. The
   function sees the original path; unknown `/api/*` paths get the API's JSON 404.
3. Static files.
4. Everything else except `/api` → `/index.html` (SPA deep links such as `/beans/123`).

`vercel build` appends its own error phase (a 404 page for non-API misses); with rule 4 it never triggers.

**Service worker:** it only precaches the app shell (no `runtimeCaching`), and
`navigateFallbackDenylist: [/^\/api\//]` keeps `/api` navigations away from the cached shell. Now
that the API is same-origin this matters, and it is unchanged.

**Function config** (`functions/api.func/.vc-config.json`): Node.js runtime `nodejs22.x` (same
major as CI and local dev; not Edge, because postgres.js needs TCP), `launcherType: Nodejs`,
`shouldAddHelpers: false` (the raw body stream reaches Hono: multipart scan uploads), `maxDuration: 90`
(a scan is ≤ ~65 s worst case: 30 s × 2 attempts + backoff), `regions: [VERCEL_FUNCTION_REGION ?? 'fra1']`.
Bundle: ~2.5 MB unminified (limit 250 MB; only `waitUntil` is taken from `@vercel/functions`, not its OIDC/cache barrel). Vercel caps request bodies at 4.5 MB; the web app sends at
most 3.75 MB (`SCAN_VISION_MAX_BYTES`), so the 8 MiB `SCAN_MAX_BYTES` default never binds there.

### Per-request connection and background work

`createVercelHandler()` reuses the Workers core: per request it opens one postgres.js connection
(`max: 1`) to the transaction pooler, runs the Hono app, and closes the connection only after the
response **and** the learnedParams refresh are done. Inside a Vercel invocation (detected through
Vercel's request context, the same one `@vercel/functions` reads) the refresh and the close are
handed to `waitUntil` from `@vercel/functions`, so the response doesn't wait for them; anywhere else
(tests, a plain Node host, the local preview) `waitUntil` would be a silent no-op, so the handler
awaits them before responding. Contract unchanged: the refreshed machine reaches clients on their
next pull. Config is parsed once per instance; misconfiguration (no `DATABASE_URL`, short token,
`AUTH_MODE=dev` without `ALLOW_DEV_AUTH=1`) fails closed with a generic 500 JSON, the log naming
the variable, never its value.

A per-request connection costs one TLS + auth handshake to the pooler in the same region (a few
ms to tens of ms). A module-level pool reused across Fluid-compute invocations would save that but
risks leaked connections on suspended instances; revisit with `attachDatabasePool` from
`@vercel/functions` if latency ever matters.

### Supabase pooler: what was checked

- **App → transaction pooler (Supavisor, port 6543).** Safe for everything the API does:
  - `prepare: false` (no named prepared statements, which a transaction pooler can't keep).
  - Every multi-statement unit is a single interactive transaction (`db.transaction`), which the
    pooler pins to one server connection.
  - The per-user write/pull lock is **`pg_advisory_xact_lock`** (`db/lock.ts`), transaction-scoped
    and released at commit, so it is correct under transaction pooling. A session-level
    `pg_advisory_lock` would not be (lock and unlock could land on different server connections);
    there is none in the code, nor any other session state (`SET`, `LISTEN`, temp tables).
  - Verified against Postgres 16 behind **PgBouncer 1.x in transaction mode**
    (`max_prepared_statements = 0`, pool size 3), through the built Vercel function: the full
    write smoke test, and 60 concurrent shot writes (REST and sync) interleaved with cursor pulls:
    60/60 written, all 60 seen by the cursor pulls, none skipped, no pooler errors. CI job
    `vercel-smoke` repeats the smoke test on every push. Supavisor itself wasn't reachable from here.
- **Migrations → session pooler (port 5432, `DIRECT_DATABASE_URL`).** One ordinary session for the
  whole run. (Drizzle's migrator happens to work through PgBouncer's transaction mode too, since it
  runs everything in one transaction, but the release step shouldn't depend on that.) Supabase's
  direct host `db.<ref>.supabase.co` is IPv6-only on the free plan and GitHub-hosted runners have
  no IPv6, hence the session pooler, which is IPv4.
- **TLS:** Supabase's dashboard strings have no `sslmode`, and postgres.js only encrypts when
  asked, so `normalizeDatabaseUrl()` adds `sslmode=require` for `*.supabase.com` / `*.supabase.co`
  hosts (an explicit `sslmode` is kept). `require` encrypts without verifying the certificate
  (libpq semantics). For `verify-full`, put Supabase's CA certificate in `NODE_EXTRA_CA_CERTS` and
  set `sslmode=verify-full` in the URL.

### Separate project, not a schema in the owner's other project

Recommended and documented: a **new Supabase project `beanz`**. A dedicated `beanz` schema in the
existing project was considered and **not implemented**, because it isn't clean here:
- The committed migrations hard-code `public` (`CREATE SEQUENCE "public"."sync_seq"`, foreign keys
  `REFERENCES "public"."machines"`); drizzle-kit generates them that way. Moving schemas means
  rewriting applied migrations or making the schema dynamic in `schema.ts` (`pgSchema(env)`), which
  drizzle-kit snapshots can't express.
- Drizzle keeps its migration journal in a shared `drizzle.__drizzle_migrations` table, which would
  collide with the other project if it uses Drizzle too.
- `search_path` per connection is unreliable through the transaction pooler (startup `options` may
  not reach the server; `SET` doesn't survive a transaction), and per-role defaults would still leave
  the `public` references above.
- Isolation is weaker anyway: one database password, one pause/upgrade/backup lifecycle, one Data API.
If no project slot is free, the clean fallback is a free **Neon** project (supported unchanged), not a schema.

### Data API and row-level security

Supabase grants its `anon` / `authenticated` roles access to new `public` tables, and the Data API
(PostgREST, also GraphQL) serves them to anyone holding the public anon key, limited only by RLS.
Beanz never uses the Data API, so the runbook turns it off, and migration
`0006_enable_rls.sql` (from `.enableRLS()` in `schema.ts`) enables RLS on every table with **no
policies**: other roles see zero rows and every write fails. The API connects as the table owner
(`postgres`), which RLS doesn't restrict (it isn't `FORCE`d), so nothing changes for Beanz.
Verified on Postgres 16 with a non-superuser owner and a Supabase-like `anon` role holding table
grants: owner reads/writes normally; `anon` reads 0 rows and inserts fail with "violates row-level
security policy". PGlite (dev/tests) is unaffected (superuser).

### Migrations and deploy order

On a push to `main`, Vercel's build and `migrate.yml` start at the same time; Vercel is usually
first. Two safeguards:
1. **Deployment Checks** (runbook step 5.6): Vercel promotes the new production version only after
   the `Migrate database` check passes. The workflow job name is kept stable for this.
2. **Migrations stay backward compatible** (required regardless): forward-only and additive. New
   columns are nullable or have defaults; a column or table is removed (or made NOT NULL without a
   default) only in a later release, after no deployed code reads or requires it (expand, then
   contract). So old code runs fine on the new schema, and during the window where new code could
   meet the old schema, only reads of brand-new columns can fail, briefly. The RLS migration is
   invisible to the app.

`migrate.yml` runs typecheck and tests first and skips with a notice when `DIRECT_DATABASE_URL` is
missing. It never deploys anything itself.

### Verify locally (what was run for this change)

```sh
# Postgres 16 (non-superuser owner) + PgBouncer in transaction mode on :56543 (see CI job vercel-smoke)
DIRECT_DATABASE_URL='postgres://beanz:…@127.0.0.1:55432/beanz' npm run db:migrate
npm run build:vercel                                   # web build + .vercel/output
DATABASE_URL='postgres://beanz:…@127.0.0.1:56543/beanz' APP_ACCESS_TOKEN=… AUTH_MODE=token VISION_MODE=mock \
  PORT=3000 npm run preview:vercel -w @beanz/api
SMOKE_TOKEN=… SMOKE_WRITE=1 node apps/api/scripts/smoke.mjs http://localhost:3000
npx vercel@66.5.0 build --prod                         # needs a .vercel/project.json; works offline, no login
```

`apps/api/test/vercel.test.ts` covers the handler with a real `Request` (PGlite), `waitUntil`
inside and outside a Vercel invocation, the Node listener, the bundled function loading on its own,
the shipped routes and the Supabase `sslmode` default.

Not verifiable here: Vercel's real platform (deploy, `waitUntil` lifetime, regions, Deployment
Checks UI), Supabase/Supavisor itself, and the current Vercel/Supabase pricing pages (blocked by
this environment's network policy).

### Environment variables

| Variable | Vercel (Production) | GitHub secret | Local (Node) | Notes |
|---|---|---|---|---|
| `DATABASE_URL` | **required**: transaction pooler, 6543 | – | optional (PGlite when unset) | |
| `DIRECT_DATABASE_URL` | – | **required** for `migrate.yml`: session pooler, 5432 | optional | migrations only |
| `APP_ACCESS_TOKEN` | **required** | – | only with `AUTH_MODE=token` | ≥ 32 chars |
| `AUTH_MODE` | `token` | – | `dev` | deployments refuse `dev` unless `ALLOW_DEV_AUTH=1` |
| `ANTHROPIC_API_KEY` | optional (no key → scan 503 `scan_not_configured`) | – | optional | never sent to the browser, never logged |
| `VISION_MODE` | `claude` | – | unset → `claude` with a key, else `mock`; e2e forces `mock` | |
| `SCAN_DAILY_LIMIT` | `50` | – | default 50 | real scans per user per UTC day |
| `VISION_MODEL`, `VISION_EFFORT`, `VISION_TIMEOUT_MS`, `SCAN_MAX_BYTES` | optional | – | optional | defaults `claude-opus-5-5`, `low`, 30000, 8 MiB |
| `VERCEL_FUNCTION_REGION` | optional, **build time** (default `fra1`) | – | – | read by `build-vercel.mjs` |
| `VERCEL_FUNCTION_MAX_DURATION` | optional, build time (default 90) | – | – | seconds |
| `CORS_ORIGINS` | not needed (same origin) | – | localhost | Workers alternative only |
| `PORT`, `PGLITE_DATA_DIR`, `MIGRATE_ON_START` | ignored | – | Node only | |
| `VITE_API_URL` / `VITE_API_BASE_URL` | **leave unset** (same origin) | – | unset (Vite proxy) | only for a split deployment |

### Label scanning on Vercel

The official SDK (`@anthropic-ai/sdk`) runs on the Node.js runtime as-is. Timeout 30 s per attempt,
one retry; `maxDuration` 90 s covers the worst case. HEIC is rejected in `claude` mode (the web app
always sends JPEG), and EXIF is stripped at byte level.

### Alternatives and upgrade path

- **Cloudflare Workers** (kept, not deployed): `apps/api/src/worker.ts` + `wrangler.toml`. Deploy
  with `wrangler deploy`, build the web app with `VITE_API_BASE_URL=<worker URL>`, and set
  `CORS_ORIGINS` to the web origin. CI checks that it still builds.
- **Any Node host:** `npm run build` → `node apps/api/dist/server.js` (set `AUTH_MODE=token` + `APP_ACCESS_TOKEN`).
- **Accounts:** add an auth mode that verifies a session/JWT from the same `Authorization` header
  (CONTRACTS.md §5); no schema change.
- **Image storage** (if scans are kept): Supabase Storage or Vercel Blob.
- Standard Postgres + a portable Hono app: moving hosts is an entry-point change, not a rewrite.
