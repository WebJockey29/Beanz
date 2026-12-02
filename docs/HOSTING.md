# Hosting plan (free tier first)

Owner: `backend-integration`. Implements D1 (commercial-ready basics on free hosting) with the
stack in `docs/DECISIONS.md`. Nothing has been signed up for yet; deployment starts in phase 2.

## Recommendation

| Piece | Service | Free tier (verify at sign-up) | Why |
|---|---|---|---|
| Web (PWA) | **Cloudflare Pages** | Unlimited static requests & bandwidth, 500 builds/month | Static Vite build; global CDN; same account as the API |
| API | **Cloudflare Workers** | 100k requests/day, 10 ms CPU per request (I/O wait not counted) | **No cold starts**, Hono runs natively, $5/month paid tier |
| Database | **Neon** Postgres | 0.5 GB storage, autosuspend after ~5 min idle | Real Postgres (same dialect as PGlite), branching, pooled endpoint |

### Why Workers over Render free

- **Cold starts decide it.** Render's free web service sleeps after 15 min idle and takes
  ~30–60 s to wake. Beanz is used in short bursts (morning coffee), so the *first* request of
  most sessions would be cold. The offline queue hides that for logging shots, but a bean scan
  is interactive: the user would wait a minute with the camera open. Workers start in
  milliseconds. Neon's own resume adds ~0.5 s at most.
- **Hono is built for Workers.** `createApp(deps)` (apps/api/src/app.ts) already takes the DB
  as a dependency and uses only Web APIs (`fetch`, `crypto.randomUUID`, `FormData`), so a
  Worker entry is ~20 lines.
- **CPU limit is fine for us.** Requests are DB/LLM I/O. The one CPU-heavy step, EXIF stripping
  of label photos, is done client-side (canvas re-encode) and only verified server-side with a
  cheap byte scan. No server-side image resizing.

### Driver compatibility (PGlite vs Postgres)

- **Dev/tests:** PGlite (WASM Postgres) on Node, in-memory for tests. It does **not** run on
  Workers and isn't meant to; production always uses `DATABASE_URL`.
- **Production:** Drizzle `postgres-js` driver (`postgres` package), already wired in
  `apps/api/src/db/client.ts` behind `DATABASE_URL`. postgres.js runs on Workers with the
  `nodejs_compat` flag (TCP via `cloudflare:sockets`) and supports the transactions and
  advisory locks `/api/sync` relies on. (Neon's HTTP driver does *not* support interactive
  transactions, so don't switch to `neon-http`.) On Workers, create the client per request and
  close it with `ctx.waitUntil(client.end())`; optionally put **Cloudflare Hyperdrive** (free
  tier) in front of Neon for pooling.
- **Migrations** never run inside the Worker (no filesystem). They run as a release step:
  `DATABASE_URL=… npm run db:migrate` from CI (GitHub Actions secret) or a laptop.

### Phase 2 deployment work (not done yet)

1. `apps/api/src/worker.ts`: `export default { fetch(req, env, ctx) { … createApp({ db, dbKind: 'postgres', config: loadConfig(env) }) … } }`.
2. `apps/api/wrangler.toml` with `compatibility_flags = ["nodejs_compat"]`, secrets via
   `wrangler secret put DATABASE_URL` / `ANTHROPIC_API_KEY`.
3. GitHub Actions: on `main`, run tests → `npm run db:migrate` against Neon → `wrangler deploy`;
   Pages builds `apps/web` (`npm run build -w @beanz/web`, output `apps/web/dist`).
4. Web calls the API at `VITE_API_BASE_URL` (or route `/api/*` to the Worker on the same
   domain to avoid CORS entirely).

**Fallback:** if Workers limits ever bite, the existing Node entry (`npm run build` →
`node apps/api/dist/server.js`) deploys unchanged to Render, Fly.io or any container host.

## Environment variables per service

| Variable | API (Worker / Node) | Web (Pages build) | Notes |
|---|---|---|---|
| `DATABASE_URL` | **secret**, required in prod | – | Neon pooled connection string, `sslmode=require` |
| `ANTHROPIC_API_KEY` | **secret**, phase 3 | – | Never sent to the browser |
| `VISION_MODE` | `claude` in prod (`mock` in dev/CI) | – | |
| `AUTH_MODE` | `dev` until accounts exist | – | |
| `CORS_ORIGINS` | `https://<project>.pages.dev,https://<custom-domain>` | – | Not needed if same-domain routing |
| `SCAN_MAX_BYTES` | optional (default 8 MiB) | – | |
| `PORT`, `PGLITE_DATA_DIR`, `MIGRATE_ON_START` | Node only | – | Ignored on Workers |
| `VITE_API_BASE_URL` | – | e.g. `https://api.<domain>` | Empty = same origin |

Local values: see `.env.example` (all optional; defaults give PGlite + mock vision).

## What the owner needs to sign up for (later, phase 2)

1. **Cloudflare** account (free): Workers + Pages. Connect the GitHub repo to Pages; create an
   API token for `wrangler deploy` from GitHub Actions.
2. **Neon** account (free): one project, one database; copy the *pooled* connection string.
3. **Anthropic Console** (phase 3): API key with a monthly spend limit set.
4. Optional: a domain (≈ $10/year, can be bought through Cloudflare).

Store all secrets in Cloudflare (Worker secrets) and GitHub Actions secrets. Never in the repo.

## Upgrade path when commercial

- **Workers Paid** ($5/month): 10M requests, 30 s CPU per request, no daily cap.
- **Neon Launch** (usage-based): more storage/compute, no autosuspend if desired, point-in-time restore.
- **Pages**: stays free for static hosting at any realistic scale.
- **Accounts:** swap the dev-user middleware for real auth (see CONTRACTS.md); no schema change.
- **Image storage** (if scans are kept): Cloudflare R2 (10 GB free, no egress fees).
- Everything is standard Postgres + a portable Hono app, so moving to AWS/GCP/Fly later is a
  driver/entry-point change, not a rewrite.
