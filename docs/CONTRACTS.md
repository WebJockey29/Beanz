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
| 401 | `unauthorized` | `AUTH_MODE=token`: missing/invalid `Authorization: Bearer` token (§5). Not retryable: ask the owner for the token |
| 403 | `forbidden` | (accounts phase) record belongs to another user |
| 404 | `not_found` | Unknown route, or record missing / deleted / not yours |
| 409 | `already_exists` | Create with an `id` that already exists |
| 413 | `payload_too_large` | Image over `SCAN_MAX_BYTES`, or sync push over 500 records |
| 415 | `unsupported_media_type` | Scan not multipart, file isn't a real JPEG/PNG/WebP/HEIC, HEIC in `claude` mode, or a damaged image |
| 422 | `not_a_coffee_bag` | Scan: the photo isn't a coffee bag label. Offer "retake" |
| 429 | `scan_limit_reached` | Scan: `SCAN_DAILY_LIMIT` real scans used today (UTC). `details: { limit, resetsAt }` |
| 500 | `internal` | Unexpected; details are logged server-side only |
| 501 | `not_implemented` | Feature behind a flag not built yet |
| 502 | `upstream_error` | Scan: the vision model failed after one retry (timeout, busy, refusal, unusable output). Retryable |
| 503 | `service_unavailable` | Database unreachable (health check) |
| 503 | `scan_not_configured` | Scan: `VISION_MODE=claude` but no (valid) `ANTHROPIC_API_KEY`. Not retryable: offer manual entry |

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
| `presetId` | string \| null (optional in the type) | built-in preset slug the machine was created from (`machineFromPreset` sets it), `null` = custom. Absent in a push = keep stored value. Enables the duplicate merge (§4) |
| `mergedIntoId` | uuid \| null (read-only, optional in the type) | server-set on a **tombstone** that was merged into another machine (§4 *Duplicate machines*); `null` otherwise. Ignored if a client sends it |
| `learnedParams` | object \| null | **owned by `packages/model`** (schema v1: `docs/MODEL.md` §3.7). A **server-maintained cache** of `learnMachine(machine, pastBags)`; see *Learned params cache* below |

#### Learned params cache [implemented]

After every shot create / update / delete (REST, or a shot actually written by `POST /api/sync`), the
API recomputes `learnMachine` from `@beanz/model` over **all live shots of that machine** (both the old
and new machine when a shot moves) and stores it in `machines.learnedParams`:

- Past bags = the machine's live shots grouped by bag, bags ordered by their first `pulledAt` (oldest
  first); shots of deleted bags are ignored. Bean features: `roastLevel`, `process`, `altitudeM`,
  `roastDate`, `isDecaf` (bean) and `frozen` (bag). `secondaryValue` = the bag's first non-null shot
  `secondarySetting`.
- No live shots left → `null`. Unchanged result → no write. Otherwise the machine row gets a new
  `updatedAt`/`seq`, so other devices receive it on their next sync pull (not in the response of the
  push that triggered it: the refresh runs after that transaction commits).
- It runs after the write has committed and **never fails the request**; on error it is logged and the
  old value stays. It is always recomputable from shots, so clients may also recompute it locally
  (`parseLearnedParams` returns null for anything it doesn't understand). A client value pushed via
  sync or `PATCH` is stored as-is until the next shot write replaces it.

### Bean (`beans`): machine-independent profile [implemented]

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
| `isDecaf` | boolean (optional in the type) | default `false`; the server always returns it. Feeds the bean prior (`docs/MODEL.md` §3.4) |
| `producer` | string \| null | ≤ 160 (farm, washing station, cooperative) |
| `altitudeRangeM` | `[min, max]` int \| null | 0–5000 m each, min ≤ max; `altitudeM` is the midpoint |
| `species` | `arabica` `robusta` `arabica_robusta` `other` \| null | |
| `robustaPct` | int \| null | 0–100 |
| `roastDegree` | number \| null | 0–200, printed roast-degree number; scale in `roastDegreeScale` |
| `roastDegreeScale` | `agtron` `colorette` `other` \| null | |
| `roastLevelBasis` | `stated` `colour_or_scale` `roast_degree` `none` \| null | what `roastLevel` rests on |
| `bestBeforeDate` | `YYYY-MM-DD` \| null | |
| `isBlend` | boolean \| null | null = unknown |
| `intendedUse` | `espresso` `filter` `omni` `other` \| null | roaster's intended brew method |
| `netWeightG` | int \| null | 1–100000 g |

The eleven fields from `producer` on are the **extraction v1 fields** (`docs/MODEL.md` §6.1, migration
`0005`). Like the round-2 fields they are `.optional()` in every schema, default `null`, and the
server always returns them; an absent key in a sync push keeps the stored value.

### Bag (`bags`) [implemented]

| Field | Type | Constraints |
|---|---|---|
| `beanId` | uuid | required, FK → beans (same user) |
| `machineId` | uuid \| null | FK → machines |
| `openedAt`, `finishedAt` | timestamp \| null | REST create defaults `openedAt` to now |
| `frozen` | boolean (optional in the type) | default `false`; the server always returns it. Beans stored frozen and ground from frozen |

**Why `frozen` is on the bag, not the bean:** a bean is the label profile (what the roaster sells)
and is shared by every bag of it; freezing is how *this* bag was stored. The same bean bought twice
may be frozen once and not the other time, and a scan never knows it. `isDecaf` is a property of the
coffee itself, so it lives on the bean.

### Shot (`shots`) [implemented]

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
| `pulledAt` | timestamp | client clock; REST create defaults to now. Lists sort by it |
| `secondarySetting` | number \| null (optional in the type) | secondary adjustment (inner burr) position when the shot was pulled; default `null` = unknown; the server always returns it |

**Round-2 fields are backward compatible.** `Bean.isDecaf`, `Bag.frozen` and `Shot.secondarySetting`
are `.optional()` in every schema (records, create, update, push), so older clients, cached
IndexedDB records and literals without them still type-check and validate. The server always
returns them. In a sync push, **an absent key keeps the stored value** (the column default on
insert); it never clears it. Send `null` / `false` explicitly to clear.

### PredictionResult (not stored) [type implemented; endpoint planned]

```json
{ "setting": 5, "range": [4, 6], "confidence": 0.62, "expectedTime": 27.5,
  "reasons": ["Medium roast starts near 5 on this grinder", "Last shot ran 4 s fast"] }
```

`range[0] <= range[1]`; `confidence` in [0, 1]. Produced by `packages/model` (offline in the
web app) and by `GET /api/predict`.

### Machine presets (`MACHINE_PRESETS` in `packages/shared/src/presets.ts`) [implemented]

Canonical built-in machine data, shared by the web app (machine set-up), the API and the model.
Not stored: picking a preset creates an ordinary Machine copy the user can edit.

```ts
interface MachinePreset {
  id: string;                          // stable slug, e.g. 'sage-barista-express'
  label: string;                       // 'Sage / Breville Barista Express (BES870/BES875)'
  brandAliases: readonly string[];     // ['Sage', 'Breville']
  modelCodes: readonly string[];       // ['BES870', 'BES875']
  machine: Omit<MachineFields, 'learnedParams'>;  // exactly the Machine field names
  notes: readonly string[];            // short "why these numbers" lines for the UI
}
```

| Preset | Dial | Secondary | Dose → yield | Time |
|---|---|---|---|---|
| `sage-barista-express` (BES870/875) | `scaleMin 1`, `scaleMax 16`, `step 1`, `stepped: true` (1 = finest) | `{ name: 'Inner burr', min: 1, max: 10, step: 1, value: 5 }` | 18 g, ratio 2 (36 g) | 25–30 s |

```ts
import { BARISTA_EXPRESS_PRESET, MACHINE_PRESETS, findMachinePreset, machineFromPreset } from '@beanz/shared';
const body = machineFromPreset(BARISTA_EXPRESS_PRESET, { id: crypto.randomUUID() }); // MachineCreate & MachineFields
await api.machines.create(body);   // or queue it for sync with deletedAt: null
```

`packages/model` should read these values instead of keeping its own copy (its
`BARISTA_EXPRESS` in `machine-adapter.ts` currently duplicates them; same numbers).

### Migrations

Drizzle Kit, versioned SQL in `apps/api/drizzle/` (`0000_init.sql`, `0001_list_indexes.sql`,
`0002_decaf_frozen_secondary.sql` (adds `beans.is_decaf`, `bags.frozen` (both `boolean NOT NULL DEFAULT false`)
and `shots.secondary_setting` (`double precision NULL`)), `0003_machine_preset_merge.sql` (adds
`machines.preset_id text NULL`, `machines.merged_into_id uuid NULL`), `0004_scan_usage.sql` (table
`scan_usage (user_id, day date, count)`, PK `(user_id, day)`: the daily scan counter; not synced),
`0005_bean_extraction_fields.sql` (the eleven nullable extraction v1 columns on `beans`), …). Edit
`apps/api/src/db/schema.ts` → `npm run db:generate` → commit the new SQL. Migrations are
forward-only; never edit an applied one.

---

## 3. Endpoints

Base path `/api`. All bodies JSON unless stated.

### `GET /api/health` [implemented]

```json
200 { "status": "ok", "version": "0.1.0", "db": "pglite", "visionMode": "mock", "scanReady": true, "time": "2026-12-01T18:05:51.034Z" }
503 { "error": { "code": "service_unavailable", "message": "Database unavailable" } }
```

`scanReady` (optional; absent on older servers) is `false` when `visionMode` is `claude` but no
`ANTHROPIC_API_KEY` is configured: `/api/scan` would answer 503 `scan_not_configured`, so the app can
offer manual entry before the user takes a photo.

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

### Beans, bags, shots [implemented]

Same rules as machines (client ids allowed, `409` on reuse, soft delete, `PATCH` rejects unknown
keys, every write bumps the sync `seq`), plus **paged lists, newest first**:

| Method & path | Body / query | Success | Errors |
|---|---|---|---|
| `GET /api/beans` | `?limit&cursor` | `200 { items: Bean[], nextCursor }` by `createdAt` desc | 400 |
| `GET /api/bags` | `?beanId&machineId&limit&cursor` | `200 { items: Bag[], nextCursor }` by `createdAt` desc | 400 |
| `GET /api/shots` | `?bagId&machineId&limit&cursor` | `200 { items: Shot[], nextCursor }` by `pulledAt` desc | 400 |
| `GET /api/{beans\|bags\|shots}/:id` | – | `200` record | 400 bad id, 404 |
| `POST /api/{beans\|bags\|shots}` | `BeanCreate` / `BagCreate` / `ShotCreate` | `201` record | 400, 409 |
| `PATCH /api/{…}/:id` | `BeanUpdate` / `BagUpdate` / `ShotUpdate` | `200` record | 400, 404 |
| `DELETE /api/{…}/:id` | – | `204` (soft delete) | 400, 404 |

- **Pagination:** `limit` 1–200 (default 50). `nextCursor` is opaque; pass it back as `?cursor=`
  for the next page; `null` = last page. Keyset-based, so rows created meanwhile don't shift pages.
  Filters combine with AND. Unknown query params → 400. Deleted records never appear in lists.
- **Defaults on create:** bean `source: 'manual'`, `tastingNotes: []`, `isDecaf: false`, other fields `null`;
  bag `machineId: null`, `openedAt: now`, `finishedAt: null`, `frozen: false`; shot `feedbackTags: []`,
  `pulledAt: now`, other optional fields (incl. `secondarySetting`) `null`.
- **Side effect:** shot writes refresh the machine's `learnedParams` cache (§2, Machine).
- **References:** a bag's `beanId`/`machineId` and a shot's `bagId`/`machineId` must be **live**
  records of this user, on create and when changed by `PATCH`; otherwise
  `400 validation_error` with `details: [{ path: 'bagId', message: '… does not exist' | '… has been deleted' }]`.
  (Sync is more lenient: soft-deleted parents are fine there, see §4.)
- **No cascade:** deleting a bean/bag/machine leaves its bags/shots alone (shot history feeds the
  model). The UI hides children of deleted parents if it wants to.

```http
GET /api/shots?bagId=9b2e…&limit=2
200
{ "items": [ { "id": "…", "bagId": "9b2e…", "machineId": "6f1c…", "grindSetting": 5, "doseG": 18, "yieldG": 36,
               "timeS": 28, "feedbackTags": ["great"], "rating": 5, "notes": null, "predictedSetting": 5,
               "predictedTime": 27.5, "pulledAt": "2026-11-30T07:00:00.000Z", "createdAt": "…", "updatedAt": "…", "deletedAt": null },
             { … } ],
  "nextCursor": "MjAyNi0xMS0zMFQwNjo1…" }

POST /api/shots
{ "bagId": "00000000-0000-4000-8000-00000000dead", "machineId": "6f1c…", "grindSetting": 5, "doseG": 18 }
400
{ "error": { "code": "validation_error", "message": "bagId: bagId 0000… does not exist",
             "details": [ { "path": "bagId", "message": "bagId 0000… does not exist" } ] } }
```

Typed client: `api.beans|bags|shots.{list(query), get(id), create(body), update(id, patch), delete(id)}`;
`list` returns `{ items, nextCursor }`.

### `POST /api/scan` [implemented: `mock` and `claude` modes]

`multipart/form-data`, field **`image`**. The result is **not saved**: the client shows it for
confirmation, then creates the Bean (`source: 'scan'`). The image is never stored or logged.

**Who does what with the image**

| Step | Web app (required) | Server |
|---|---|---|
| Format | Re-encode every photo to **JPEG** through a canvas (`apps/web/src/lib/image.ts`), long edge ~1600 px, quality ~0.85 (≈0.2–0.8 MB) | Checks magic bytes, not just the declared MIME. `claude` mode accepts JPEG/PNG/WebP only: **HEIC/HEIF → 415** (Workers can't convert it). `mock` mode still accepts HEIC |
| Size | Stay well under 3.75 MiB | `SCAN_MAX_BYTES` (8 MiB) → 413; in `claude` mode also > 3.75 MiB → 413 (Claude's 5 MB base64 per-image limit) |
| Metadata | The canvas re-encode drops EXIF/GPS and applies the orientation | **Always** strips EXIF/GPS/XMP/IPTC/comments again at byte level (JPEG APP1/APP3–13/APP15/COM, PNG eXIf/text chunks, WebP EXIF/XMP) before sending; pixels untouched. A raw (not re-encoded) JPEG loses its orientation tag |

**Modes** (`VISION_MODE`): `mock` returns the fixture below (no network, no cost; used by e2e).
`claude` sends the image to the Claude Messages API (model `VISION_MODEL`, default `claude-opus-5-5`)
with the extraction spec from `@beanz/model` (`BEAN_EXTRACTION`: system prompt, user prompt with
`{{today}}` = server UTC date, JSON output constrained to its schema via structured outputs), then
`normalise(raw, { today })`. Unset `VISION_MODE` = `claude` if a key is set, else `mock`; production
sets `claude` (wrangler.toml), so a missing key is a 503, never fake data.

```json
200 { "mode": "claude",
      "profile": { "roaster": "Square Mile Coffee Roasters", "name": "Konga", "origin": "Ethiopia", "region": "Yirgacheffe",
                   "altitudeM": 1950, "variety": "Heirloom", "process": "washed", "roastLevel": "light",
                   "roastDate": "2026-11-20", "tastingNotes": ["jasmine", "bergamot", "peach"],
                   "producer": "Konga Washing Station", "altitudeRangeM": [1800, 2100], "species": "arabica",
                   "robustaPct": 0, "roastDegree": 78, "roastDegreeScale": "agtron", "roastLevelBasis": "stated",
                   "bestBeforeDate": null, "isBlend": false, "intendedUse": "filter", "netWeightG": 250, "isDecaf": false },
      "confidence": { "roaster": 0.97, "name": 0.95, "…": "one 0–1 number per profile key" },
      "evidence": { "roastLevel": "LIGHT ROAST", "roastDate": "Roasted on 20/11/26", "bestBeforeDate": null, "…": "…" },
      "checkThis": ["species", "robustaPct"],
      "warnings": [] }
```

- `profile` = `BeanDraft`: every field may be `null` (`tastingNotes` `[]`). It includes the extraction
  v1 fields and `isDecaf` (`null` = label doesn't say; save as `false`). `confidence` has exactly the
  `profile` keys (`roastLevelBasis` shares `roastLevel`'s).
- `evidence` (optional): the label text each field was read from, verbatim, keyed by profile field.
  Show it as `Read: "…"` under flagged fields.
- `checkThis` (optional): profile fields that have a value but confidence < 0.6. Flag them "Check this".
- `warnings`: human-readable notes (e.g. a best-before that has passed). Show on the review screen.
- A field that still fails the Bean contract after `normalise` is dropped (`null`, confidence 0, plus a
  warning) rather than failing the scan.

**Errors**

| HTTP | `code` | When / what the app should do |
|---|---|---|
| 400 | `validation_error` | missing or empty `image` |
| 413 | `payload_too_large` | over `SCAN_MAX_BYTES`, or over 3.75 MiB in `claude` mode → re-encode smaller |
| 415 | `unsupported_media_type` | not multipart / not an image / damaged file / HEIC in `claude` mode (`details.accepted` lists the types) → send JPEG |
| 422 | `not_a_coffee_bag` | the model says it isn't a coffee bag label → "retake" |
| 429 | `scan_limit_reached` | `SCAN_DAILY_LIMIT` (default 50) real scans per user per UTC day; `details: { limit, resetsAt }` → manual entry |
| 502 | `upstream_error` | timeout (30 s per attempt), 429/5xx/overloaded after **one** retry with backoff, refusal, or unusable output → "try again" |
| 503 | `scan_not_configured` | no key, or the key was rejected (401/403/402) → manual entry; not retryable |

Only scans that reach the model count toward the daily cap; failures that cost nothing (bad key,
429/overloaded) are refunded. Logs carry the outcome, upstream request id, model, token counts and
timing, never the key or the image.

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
  "rejected": [ { "entity": "shots", "id": "<id>", "code": "missing_reference", "retryable": true,
                  "message": "bagId … is not on the server yet (push bags first, then retry)" } ],
  "changes":  { "machines": [Machine…], "beans": [Bean…], "bags": [Bag…], "shots": [Shot…] } }
```

Rejections carry `retryable` (see `SYNC_REJECTION_CODES` in `packages/shared/src/sync.ts`):

| `code` | `retryable` | Meaning | Client action |
|---|---|---|---|
| `validation_error` | false | Invalid record (schema / cross-field rule) | Remove from outbox, flag the record for the user |
| `forbidden` | false | Id belongs to another account | Remove from outbox, flag |
| `missing_reference` | **true** | A parent (bean/bag/machine) isn't on the server **yet** | Keep queued; push again after the parent is accepted |
| `deleted` | false | Record was deleted on the server; deletes win | Remove from outbox; the server tombstone is in `changes`, apply it |

Rules:

1. **Client ids.** Records are created offline with `crypto.randomUUID()`. The same id is used
   everywhere; there is no id remapping.
2. **Full records.** A push item is the *whole* record (`…Fields` + `id` + `deletedAt`;
   `updatedAt` optional and informational). Deleting = pushing the record with `deletedAt` set.
3. **Last-write-wins by server-received time.** The server upserts each record and sets
   `updatedAt` to the time *it received* the push. Client clocks are never compared. Whatever
   live version arrives last wins (field set replaced as a whole).
4. **Deletes win.** A tombstone is final. Pushing a tombstone for a record edited on the server
   meanwhile deletes it. Pushing a live version of a record that is already deleted on the server
   is rejected as `deleted` (not retryable) and the server's tombstone is added to `changes` (even
   when the cursor is already past it), so the client converges. There is no un-delete; create a
   new record instead. Re-sending a tombstone is a no-op. A tombstone for a record the server
   never had, whose parent is also unknown, is accepted as a no-op.
5. **Idempotent.** Upsert by id. Replaying a record whose content equals the server's (e.g. the
   response was lost) is accepted **without** a write: `updatedAt` and `seq` stay unchanged, so
   other devices don't re-download it. Safe to retry any sync.
6. **Order & references.** Within one request the server applies `machines → beans → bags → shots`,
   whatever the JSON order, so one push can carry a whole new tree. Across requests the client
   must send parents first (step 2 below). A child whose parent isn't on the server for this user
   is rejected `missing_reference` with `retryable: true`. Parents may be soft-deleted (the
   delete may have been made offline before the child was pushed). Within one entity array, a
   repeated id is applied in array order (the later copy wins).
7. **Per-record rejection.** Invalid records are listed in `rejected`; the rest of the batch is
   still applied. Only envelope errors (bad JSON, bad cursor, > 500 records) fail the whole request.
8. **Cursor.** Opaque string (currently a decimal sequence number). `null` = pull everything.
   Each write takes the next value of a global Postgres sequence; the pull returns rows of this
   user with `seq > cursor`, ascending, max 500 per response, tombstones included. If `hasMore`
   is true, sync again at once with the new cursor.
9. **Pull includes your own push** (with server timestamps). Accepted ids are applied to the
   server *before* the pull, so they come back in `changes` if their `seq` is past the cursor.
10. **Consistency.** Each sync is one transaction holding a per-user advisory lock, as do REST
    writes, so sequence values become visible in order and a cursor can't skip a late commit.
11. **Limits:** ≤ 500 pushed records per request (`413` otherwise; split the outbox).

### How a client syncs (the algorithm the web app implements)

Local state in IndexedDB:

- **Stores** `machines`, `beans`, `bags`, `shots`: the latest known full record per id (server
  shape: `Machine`, `Bean`, …, tombstones kept with `deletedAt` set; the UI filters them out).
- **Outbox**: one entry per dirty record, keyed `entity:id`, `{ entity, id, version, queuedAt }`.
  `version` is a local counter bumped on every local edit. It holds *ids*, not payloads: the
  payload sent is always the current local record, so 10 edits offline = 1 push.
- **Meta**: `cursor` (string \| null; `null` on a fresh device), and a "flagged" list of
  non-retryable rejections to show the user.

**Local write** (create / edit / delete, online or not): in one IndexedDB transaction, write the
full record to its store (`deletedAt = now` for a delete; keep the rest of the fields) and upsert
its outbox entry with `version + 1`. Then trigger a sync if online. A record created and deleted
before it was ever synced may simply be dropped from both store and outbox.

**Sync run** (on app start, on `online`, after local writes (debounced ~1 s), and periodically
while open; never two at once: hold a lock, e.g. Web Locks API):

1. Read `cursor`.
2. **Build a batch**: take outbox entries ordered by entity (`machines`, `beans`, `bags`,
   `shots`), then by `queuedAt`; take at most **500**. Remember each
   entry's `version`. For each, read the current record from its store and build
   `{ …fields, id, deletedAt }` (`createdAt`/`updatedAt` may be left in; `updatedAt` is ignored).
3. `POST /api/sync { cursor, changes }`. On a network error / 5xx / timeout: stop, keep
   everything as is, retry later with backoff (the same push is safe to replay, rule 5).
   On `413`: halve the batch size and retry. On another 4xx: log it, stop, and surface it.
4. **Settle the outbox** (one IndexedDB transaction with steps 5 and 6):
   - every id in `accepted`: delete its outbox entry *only if* the entry's `version` still equals
     the version sent (otherwise the user edited it during the request; it stays queued);
   - every `rejected` item with `retryable: false`: delete its outbox entry (same version check)
     and add it to "flagged";
   - `retryable: true` (`missing_reference`): leave it queued.
5. **Apply `changes`**: for each record, if the outbox still has an entry for that id, skip it
   (the local edit is newer and will win when pushed, rule 3); otherwise put it in the store,
   replacing the local copy (tombstones too). This also applies the server tombstone for
   `deleted` rejections, since their outbox entries were removed in step 4.
6. Save `cursor = response.cursor` (only now, in the same transaction as steps 4–5).
7. **Loop**: if `hasMore` is true, go to step 2 at once (it may carry the next push batch or be
   empty). Otherwise, if the outbox still has sendable entries *and* this round made progress
   (something was accepted), go to step 2. Otherwise stop.
8. A `missing_reference` entry that is still stuck after a run in which its parent is no longer
   in the outbox (the parent was rejected or never existed) is moved to "flagged".

**Fresh device / reinstall**: `cursor = null`, empty outbox → step 7 loops while `hasMore`,
500 records per round, until everything (including tombstones) is local.

**Long offline period**: the outbox may hold thousands of entries; step 2 sends them 500 at a
time, parents first, so `missing_reference` should only appear when a parent itself was rejected.

`apps/api/test/sync-offline.test.ts` contains a ~60-line reference implementation
(`OfflineClient`) of exactly this algorithm, exercised against the real API for each scenario
above (fresh device, 1,200-record backlog, dropped response, delete vs edit both ways,
out-of-order parents).

REST writes (`POST/PATCH/DELETE` on machines, beans, bags and shots) bump `seq` too, so other
devices see them on their next sync.

### Duplicate machines (offline first launch) [implemented server-side; client part planned]

**Problem.** A second device that can't reach the server on first launch doesn't know the owner
already has a Barista Express, so onboarding creates another one (new client id). Its bags and
shots point at that duplicate, and the model's learning is split across two machines.

**Server rule** (in `POST /api/sync`, `apps/api/src/routes/sync.ts`). When the request's `cursor` is
**`null`** (this device has never completed a sync) and it pushes a machine that

1. is new to the server (unknown id) and live (`deletedAt: null`),
2. has a non-null `presetId`, and
3. equals, on every field except `learnedParams`, a live, unmerged machine of **the same user**
   with that `presetId` (oldest first),

then the pushed machine is stored as a **tombstone** with `mergedIntoId = <existing id>`. It is
listed in `accepted` (nothing to fix) and returned in `changes.machines` like any tombstone.
From then on, any pushed **bag or shot** (any cursor, any request) whose `machineId` is a merged
machine is re-pointed to its target before it is stored, so the pull returns it with the target's
`machineId`; the target's `learnedParams` is refreshed from the combined shots. Pushing the merged
machine itself again is accepted as a no-op and its tombstone is returned again.

Why these conditions: a device that has synced before knows the existing machines, so a duplicate
it creates is intentional (a second grinder of the same model) and is never merged. Machines that
differ in any setting (dial range, inner burr, dose, target time, name) are kept apart. Matching
is scoped to the user, so it stays correct with multiple accounts (D2). REST `POST /api/machines`
never merges.

**Client (web) part, for `frontend-ux`:**

- Create preset machines with `machineFromPreset(preset, { id })`: it now sets `presetId`. Keep
  `presetId` in the local record and in every push (it is part of the full record).
- When applying pulled `changes.machines`, for a record with `mergedIntoId` set (always a
  tombstone): re-point local state from its `id` to `mergedIntoId`: `meta.activeMachineId`,
  `meta.currentBags[<id>]` (move the entry to the target's key unless the target already has one),
  and the `machineId` of any local bag/shot still in the outbox (rewrite the store record; the
  server would re-point it anyway, this just keeps the UI consistent until the next pull). Then
  apply the tombstone as usual. Pulled bags/shots already carry the target id.
- Nothing else changes: the merged machine is never shown again (it is a tombstone), and no
  rejection is flagged.

---

## 5. Auth (D2: single user now, accounts later)

- `apps/api/src/middleware/auth.ts` runs on every `/api/*` request and sets `c.get('userId')`.
  With `AUTH_MODE=dev` (local dev, tests) it is the fixed dev user
  `00000000-0000-4000-8000-000000000001`.
- **`AUTH_MODE=token` [implemented]** (every deployment: the Vercel function, or the alternative
  Worker; both refuse `dev`): every `/api/*`
  request except `GET /api/health` and CORS preflights must send
  `Authorization: Bearer <APP_ACCESS_TOKEN>` (a ≥ 32-char random secret env var, compared in
  constant time). A valid token acts as the owner (same user id as above), so no data moves when
  it is switched on. Otherwise `401 { error: { code: 'unauthorized', message: 'Missing access token' | 'Invalid access token' } }`
  with `WWW-Authenticate: Bearer` (CORS headers included, so the browser can read it). Rotating
  the token = changing the secret and redeploying; every device then re-enters it.
- **Where the API lives [changed 2026-12-04, Vercel]:** production serves the web app and the API
  from **one origin** (`https://<project>.vercel.app`, API under `/api/*`). The web build sets no
  `VITE_API_URL` / `VITE_API_BASE_URL`, so the client calls relative `/api/...` exactly as in dev
  (Vite proxy) and no CORS preflight happens. The variables still work for a split deployment
  (the alternative Workers host). Nothing else changed for the client: same endpoints, same
  bearer token, same one-time `#token=` link. Unknown `/api/*` paths answer the JSON 404, never
  the app shell; any other path (e.g. `/beans/123`) serves the app shell.

**Client (web) part of token mode, for `frontend-ux`:**

- Store the token in `localStorage['beanz.accessToken']` (not IndexedDB, so "clear data" of the
  offline store doesn't lose it; not a cookie, so it never rides on cross-site requests).
- **One-time link:** on start-up, if `location.hash` contains `token=<value>` (the owner opens
  `https://<app>/#token=…` once per device), save it and immediately remove it with
  `history.replaceState(null, '', location.pathname + location.search)`. A hash is never sent to
  any server or logged.
- **iPhone:** an app added to the Home Screen does not share storage with Safari, so a token
  saved from the link in Safari is not in the installed app. The paste sheet (below) must be
  reachable on first launch of the installed app when no token is stored and `/api/sync` returns 401.
- Send it on every request: ``createApiClient({ baseUrl, headers: () => (token ? { authorization: `Bearer ${token}` } : {}) })``.
- On `ApiError` with `status === 401` (any call, including `/api/sync`): stop the sync loop (not a
  network error: no backoff retries), keep the outbox, and show a small "Enter access code" sheet
  (paste field + Save) reachable from Settings too. After saving, sync again. Local use of the app
  keeps working offline meanwhile.
- `GET /api/health` needs no token, so the app can tell "server up, token wrong" from "offline".
- In dev (`npm run dev`, `AUTH_MODE=dev`) no token is needed; sending one is harmless.
- Every query filters on `userId`; nothing else in the routes knows how the user was found.
- **Later:** add `AUTH_MODE=session|jwt`. The middleware verifies the same
  `Authorization: Bearer <token>` header (or a session cookie), returns `401 unauthorized` if
  missing/invalid, and sets `userId` from it, so the web's token plumbing above is reused. A `users` table arrives with that migration; existing rows are claimed with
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
const { items: shots, nextCursor } = await api.shots.list({ bagId, limit: 20 });
const result = await api.sync({ cursor, changes: { shots: queued } });
```

Zod is a dependency of `@beanz/shared` (v4). If a workspace also imports `zod` directly, pin
the same version (`4.6.7`) so there's one copy.
