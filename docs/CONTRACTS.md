# Beanz contracts: data model, API, sync

Owner: `backend-integration`. The **source of truth in code** is `packages/shared` (Zod
schemas + inferred TS types + typed client). This document explains it. A change to either one
goes through the manager, and both are updated together.

Status legend: **[implemented]** exists and is tested · **[planned]** designed here, not built yet.

---

## 1. Conventions

- JSON over HTTPS, `camelCase` fields. DB columns are `snake_case` (Drizzle maps them).
- **Ids** are UUIDs. Clients generate them (`crypto.randomUUID()`) so records can be created
  offline. The server generates one if `id` is omitted on a REST create.
- **Timestamps** are ISO-8601 UTC strings (`2026-12-01T18:05:51.051Z`). `roastDate` is a
  calendar date (`YYYY-MM-DD`).
- Every record has `createdAt`, `updatedAt` (both server-set) and `deletedAt` (`null` while
  live). Deletes are **soft** (tombstones), so they sync.
- Every row has a `user_id` column (not exposed in JSON). Every query is scoped to the
  request's user (see §5).
- Numbers are plain JSON numbers (Postgres `double precision`); grams, seconds and metres.
- Errors: every non-2xx response is

  ```json
  { "error": { "code": "validation_error", "message": "scaleMin must be less than scaleMax", "details": [ … ] } }
  ```

  `details` is optional (Zod issues `[{ path, message }]` for validation errors).

| HTTP | `code` | When |
|---|---|---|
| 400 | `invalid_json` | Body is not valid JSON |
| 400 | `validation_error` | Schema / cross-field rule failed, malformed id or cursor |
| 401 | `unauthorized` | (accounts phase) missing/invalid credentials |
| 403 | `forbidden` | (accounts phase) record belongs to another user |
| 404 | `not_found` | Unknown route, or record missing / deleted / not yours |
| 409 | `already_exists` | Create with an `id` that already exists |
| 413 | `payload_too_large` | Image over `SCAN_MAX_BYTES`, or sync push over 500 records |
| 415 | `unsupported_media_type` | Scan not multipart, or file isn't a real JPEG/PNG/WebP/HEIC |
| 500 | `internal` | Unexpected; details are logged server-side only |
| 501 | `not_implemented` | Feature behind a flag not built yet (e.g. `VISION_MODE=claude`) |
| 502 | `upstream_error` | (phase 3) vision provider failed after retry |
| 503 | `service_unavailable` | Database unreachable (health check) |

The typed client throws `ApiError { status, code, message, details }`; `status === 0`
(`code: 'network_error'`) means offline → queue and retry.

---

## 2. Data model

All four tables share: `id uuid PK` (client-generatable), `user_id uuid NOT NULL`,
`created_at`, `updated_at` (timestamptz, NOT NULL), `deleted_at` (timestamptz, NULL),
`seq bigint NOT NULL DEFAULT nextval('sync_seq')` (internal change counter for sync; not in
JSON), and an index on `(user_id, seq)`.

> `user_id` is **NOT NULL** (the brief said "nullable"). The auth middleware always resolves
> a user (the fixed dev user today), so NOT NULL costs nothing now and avoids a backfill
> migration when accounts arrive.

### Machine (`machines`) [implemented]

| Field | Type | Constraints / default |
|---|---|---|
| `name` | string | 1–80 chars, required |
| `brand`, `model` | string \| null | ≤ 80 |
| `scaleMin`, `scaleMax` | number | required; `scaleMin < scaleMax` (min = finest) |
| `step` | number | > 0, default 1 |
| `stepped` | boolean | default `true` (false = stepless) |
| `scaleLabels` | string[] \| null | labelled scales, one label per step |
| `secondaryAdjustment` | `{ name, min, max, step, value }` \| null | e.g. Barista Express inner burr |
| `defaultDose` | number (g) | (0, 40], default 18 |
| `defaultRatio` | number | (0, 10], default 2 (18 g → 36 g) |
| `targetTimeMin`, `targetTimeMax` | number (s) | default 25 / 30; min ≤ max |
| `learnedParams` | object \| null | **owned by `packages/model`** (e.g. per-machine `k`); opaque to the API |

### Bean (`beans`): machine-independent profile [schema + sync implemented; REST planned]

| Field | Type | Constraints |
|---|---|---|
| `name` | string | 1–160, required |
| `roaster`, `origin`, `region`, `variety` | string \| null | |
| `altitudeM` | int \| null | 0–5000 m (midpoint if the label gives a range) |
| `process` | `washed` `natural` `honey` `anaerobic` `wet_hulled` `other` \| null | |
| `roastLevel` | `light` `medium_light` `medium` `medium_dark` `dark` \| null | |
| `roastDate` | `YYYY-MM-DD` \| null | |
| `tastingNotes` | string[] | ≤ 20, default `[]` |
| `source` | `scan` `manual` `import` | default `manual` |
| `scanImageRef` | string \| null | opaque ref to a stored, EXIF-stripped image (if kept) |
| `extractionConfidence` | `{ [field]: 0..1 }` \| null | from the scan |

### Bag (`bags`) [schema + sync implemented; REST planned]

| Field | Type | Constraints |
|---|---|---|
| `beanId` | uuid | required, FK → beans (same user) |
| `machineId` | uuid \| null | FK → machines |
| `openedAt`, `finishedAt` | timestamp \| null | |

### Shot (`shots`) [schema + sync implemented; REST planned]

| Field | Type | Constraints |
|---|---|---|
| `bagId` | uuid | required, FK → bags |
| `machineId` | uuid | required, FK → machines |
| `grindSetting` | number | required (in the machine's scale units) |
| `doseG` | number | (0, 40], required |
| `yieldG` | number \| null | (0, 200] |
| `timeS` | number \| null | (0, 300] |
| `feedbackTags` | array of `bitter` `sour` `harsh` `watery` `too_fast` `too_slow` `channeling` `great` | default `[]` |
| `rating` | int 1–5 \| null | |
| `notes` | string \| null | ≤ 2000 |
| `predictedSetting`, `predictedTime` | number \| null | what the model recommended before this shot (evaluation) |
| `pulledAt` | timestamp | client clock; default now |

### PredictionResult (not stored) [type implemented; endpoint planned]

```json
{ "setting": 5, "range": [4, 6], "confidence": 0.62, "expectedTime": 27.5,
  "reasons": ["Medium roast starts near 5 on this grinder", "Last shot ran 4 s fast"] }
```

`range[0] <= range[1]`; `confidence` in [0, 1]. Produced by `packages/model` (offline in the
web app) and by `GET /api/predict`.

### Migrations

Drizzle Kit, versioned SQL in `apps/api/drizzle/` (`0000_init.sql`, …). Edit
`apps/api/src/db/schema.ts` → `npm run db:generate` → commit the new SQL. Migrations are
forward-only; never edit an applied one.

---

## 3. Endpoints

Base path `/api`. All bodies JSON unless stated.

### `GET /api/health` [implemented]

```json
200 { "status": "ok", "version": "0.1.0", "db": "pglite", "visionMode": "mock", "time": "2026-12-01T18:05:51.034Z" }
503 { "error": { "code": "service_unavailable", "message": "Database unavailable" } }
```

### Machines [implemented — the reference CRUD pattern]

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/machines` | – | `200 { "items": Machine[] }` (live only, oldest first) | – |
| `GET /api/machines/:id` | – | `200 Machine` | 400 bad id, 404 |
| `POST /api/machines` | `MachineCreate` | `201 Machine` | 400, 409 `already_exists` |
| `PATCH /api/machines/:id` | `MachineUpdate` (any subset; unknown keys rejected) | `200 Machine` | 400 (rules checked after merge), 404 |
| `DELETE /api/machines/:id` | – | `204` (soft delete) | 400, 404 (incl. already deleted) |

```http
POST /api/machines
{ "id": "6f1c…", "name": "Barista Express", "brand": "Sage", "scaleMin": 1, "scaleMax": 16,
  "secondaryAdjustment": { "name": "Inner burr", "min": 1, "max": 10, "step": 1, "value": 5 } }

201
{ "id": "6f1c…", "createdAt": "…", "updatedAt": "…", "deletedAt": null,
  "name": "Barista Express", "brand": "Sage", "model": null, "scaleMin": 1, "scaleMax": 16,
  "step": 1, "stepped": true, "scaleLabels": null,
  "secondaryAdjustment": { "name": "Inner burr", "min": 1, "max": 10, "step": 1, "value": 5 },
  "defaultDose": 18, "defaultRatio": 2, "targetTimeMin": 25, "targetTimeMax": 30, "learnedParams": null }
```

### Beans, bags, shots [planned — phase 1/2]

Same shape as machines: `GET /api/{beans|bags|shots}`, `GET/PATCH/DELETE …/:id`, `POST …`
with `BeanCreate`/`BagCreate`/`ShotCreate` and `…Update` (already in `packages/shared`).
Additional filters: `GET /api/bags?beanId=&machineId=`, `GET /api/shots?bagId=&machineId=`
(ordered by `pulledAt`). Creating a bag/shot with a reference that doesn't exist (for this
user) → `400 validation_error`.

### `POST /api/scan` [implemented in mock mode]

`multipart/form-data`, field **`image`**: JPEG, PNG, WebP or HEIC/HEIF, ≤ `SCAN_MAX_BYTES`
(default 8 MiB). The type is checked by magic bytes, not just the declared MIME. The result is
**not saved**: the client shows it for confirmation, then creates the Bean (`source: 'scan'`).

```json
200 { "mode": "mock",
      "profile": { "roaster": "Mock Roasters", "name": "Ethiopia Yirgacheffe Konga", "origin": "Ethiopia",
                   "region": "Yirgacheffe", "altitudeM": 1950, "variety": "Heirloom", "process": "washed",
                   "roastLevel": "light", "roastDate": "2026-11-20", "tastingNotes": ["jasmine", "bergamot", "peach"] },
      "confidence": { "roaster": 0.97, "name": 0.93, "origin": 0.99, "region": 0.9, "altitudeM": 0.72,
                      "variety": 0.6, "process": 0.88, "roastLevel": 0.55, "roastDate": 0.81, "tastingNotes": 0.85 },
      "warnings": ["Mock extraction: VISION_MODE=mock, the image was not analysed."] }
```

Errors: 400 (missing `image`/empty), 413, 415, 501 (`VISION_MODE=claude` until phase 3),
502 `upstream_error` (phase 3). Every `profile` field may be `null`; `confidence` keys match
`profile` keys. Phase 3: strip EXIF/GPS, call Claude vision with the schema/prompt from
`packages/model/src/extraction`, validate with `ScanResponse`.

### `POST /api/sync` [implemented for all four entities; see §4]

### `GET /api/predict?machineId=…&bagId=…` or `&beanId=…` [planned — phase 4]

`200 PredictionResult`; 400 if `machineId` missing or neither `bagId` nor `beanId`; 404 unknown ids.

### `POST /api/import/localstorage` [planned — phase 2]

Migrates the legacy `beanz.v1` blob. Request = the blob as stored by `legacy/src/app.js`:

```json
{ "bags": [ { "id": "…", "name": "Example: Brazil Cerrado", "roast": "medium", "created": "2026-…Z",
              "shots": [ { "setting": 6, "dose": 18, "time": 19, "yield": 40, "taste": "sour", "at": "2026-…Z" } ] } ],
  "currentId": "…" }
```

Mapping: one Machine "Barista Express" (Sage, 1–16, inner burr) if the user has none · each
legacy bag → Bean (`name`, `roastLevel` = `roast`, `source: 'import'`) + Bag (same `id`,
`openedAt` = `created`) · each shot → Shot (`grindSetting` = `setting`, `doseG` = `dose`,
`timeS` = `time`, `yieldG` = `yield`, `pulledAt` = `at ?? bag.created`, `feedbackTags`:
`sour → ['sour']`, `bitter → ['bitter']`, `balanced → ['great']`). Idempotent: re-importing the
same blob doesn't duplicate (bag ids reused; shot ids derived deterministically from bag id +
index). Response `{ machines, beans, bags, shots }` counts. `currentId` is client-only state.

---

## 4. Offline sync protocol (D5)

The web app writes every change to IndexedDB first, queues it, and calls `POST /api/sync`
whenever it is online. One request both **pushes** local changes and **pulls** server changes.

```http
POST /api/sync
{ "cursor": "1234" | null,
  "changes": { "machines": [MachinePush…], "beans": […], "bags": […], "shots": […] } }

200
{ "cursor": "1290", "hasMore": false,
  "accepted": { "machines": ["<id>"…], "beans": [], "bags": [], "shots": [] },
  "rejected": [ { "entity": "shots", "id": "<id>", "code": "missing_reference", "message": "bagId … does not exist (push bags first)" } ],
  "changes":  { "machines": [Machine…], "beans": [Bean…], "bags": [Bag…], "shots": [Shot…] } }
```

Rules:

1. **Client ids.** Records are created offline with `crypto.randomUUID()`. The same id is used
   everywhere; there is no id remapping.
2. **Full records.** A push item is the *whole* record (`…Fields` + `id` + `deletedAt`;
   `updatedAt` optional and informational). Deleting = pushing the record with `deletedAt` set.
3. **Last-write-wins by server-received time.** The server upserts each record and sets
   `updatedAt` to the time *it received* the push. Client clocks are never compared. Whatever
   push arrives last wins, field set and tombstone included (so a stale offline edit pushed
   after a delete un-deletes the record; acceptable for a single user).
4. **Idempotent.** Upsert by id: replaying a push (e.g. the response was lost) leaves the same
   state. Safe to retry any sync.
5. **Order & references.** The server applies `machines → beans → bags → shots`, so one push
   can carry a whole new tree. A child whose parent doesn't exist for this user is rejected
   with `missing_reference`; parents may be soft-deleted.
6. **Per-record rejection.** Invalid records are listed in `rejected` (`validation_error`,
   `missing_reference`, `forbidden` for an id owned by another account); the rest of the batch
   is still applied. The client should drop or flag rejected items, not retry them unchanged.
   Only envelope errors (bad JSON, bad cursor, > 500 records) fail the whole request.
7. **Cursor.** Opaque string (currently a decimal sequence number). `null` = pull everything.
   Each write takes the next value of a global Postgres sequence; the pull returns rows of this
   user with `seq > cursor`, ascending, max 500 per response. If `hasMore` is true, sync again
   at once with the new cursor (and an empty push). Store the cursor only after the response is
   fully applied locally.
8. **Pull includes your own push** (with server timestamps) and tombstones. Apply pulled
   records by id, overwriting local copies, *except* records with unsent local edits that are
   newer: keep those in the queue; they win when pushed (rule 3).
9. **Consistency.** Each sync is one transaction holding a per-user advisory lock, as do REST
   writes, so sequence values become visible in order and a cursor can't skip a late commit.
10. Limits: ≤ 500 pushed records per request (`413` otherwise; split the queue).

REST writes (`POST/PATCH/DELETE /api/machines`) bump `seq` too, so other devices see them on
their next sync.

---

## 5. Auth (D2: single user now, accounts later)

- `apps/api/src/middleware/auth.ts` runs on every `/api/*` request and sets `c.get('userId')`.
  With `AUTH_MODE=dev` (the only mode today) it is the fixed dev user
  `00000000-0000-4000-8000-000000000001`.
- Every query filters on `userId`; nothing else in the routes knows how the user was found.
- **Later:** add `AUTH_MODE=session|jwt`. The middleware verifies `Authorization: Bearer <token>`
  (or a session cookie), returns `401 unauthorized` if missing/invalid, and sets `userId` from
  it. A `users` table arrives with that migration; existing rows are claimed with
  `UPDATE … SET user_id = <new user> WHERE user_id = <dev user>`. The client passes the token
  through `createApiClient({ headers: () => ({ authorization: … }) })`.

---

## 6. Using `@beanz/shared` from other workspaces

`packages/shared` ships **TypeScript source** (`"exports": { ".": "./src/index.ts" }`); there is
no build step. Consumers compile it themselves:

- **Vite (apps/web):** works out of the box (the workspace symlink resolves outside
  `node_modules`, so Vite transpiles it like app code).
- **Node (apps/api):** run via `tsx` in dev; `npm run build` bundles it with esbuild.
- **Vitest:** works out of the box.
- **tsc:** use `"moduleResolution": "Bundler"` (inherit `tsconfig.base.json`). The shared
  sources use extensionless relative imports.

Add the dependency (from the repo root):

```sh
npm install @beanz/shared@0.1.0 -w @beanz/web    # adds "@beanz/shared": "0.1.0"
```

```ts
import { createApiClient, Machine, MachineCreate, FEEDBACK_TAGS, type PredictionResult } from '@beanz/shared';

const api = createApiClient({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '' });
const machines = await api.machines.list();
const result = await api.sync({ cursor, changes: { shots: queued } });
```

Zod is a dependency of `@beanz/shared` (v4). If a workspace also imports `zod` directly, pin
the same version (`4.6.7`) so there's one copy.
