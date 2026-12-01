# Beanz prediction model

Owner: `prediction-model`. Code: `packages/model` (`@beanz/model`). Pure TypeScript with no runtime
dependencies and no I/O. The same module runs in the browser for offline predictions and on the server.

Status: **Phase 0**. The package is a faithful port of `legacy/src/dialin.js` plus an evaluation
harness. The algorithm has not changed yet.

---

## 1. The current model (Phase 0 = legacy)

Shot time, normalised to the target yield (`dose × ratio`), is linear in the grind setting over
the espresso range:

```
t36 = delay + (time − delay) · (dose·ratio / yield)        delay = min(6 s, time/2)
t36(setting) ≈ a − k · setting                             a: this bag, k: s per grind step
```

| Level | Parameter | How it's learned |
|---|---|---|
| Machine and user (all previous bags) | `k` | Pooled within-bag slope: `k = (τ·3 + Σsxy) / (τ + Σsxx)`, τ = 2 step². Each bag has its own intercept, so bean differences don't bias the slope. |
| | preferred time | Shrinkage mean of shots tasted `balanced`, with 3 pseudo-shots at the window midpoint, clamped to the window |
| | start per roast | Median of each bag's last good setting, per roast. Falls back to the pooled "medium-equivalent" median ±1, then 5 ±1 |
| This bag | `k_bag` | Precision-weighted blend of the machine `k` (prior precision `1/(1/kEvidence + 1/6)`) and this bag's slope |
| | anchor | Every shot is projected along the line to the latest setting, then averaged with weights of half-life 2 shots × the robust weight |
| Robustness | | One IRLS pass. Residuals above 4 s are weighted `4/r`. `k` is clamped to [0.5, 12] |

Next setting: `last + (anchorT − target)/k`, rounded and clamped to 1–16. The target is the
preferred time, +2 s after a sour shot and −2 s after a bitter one, clamped to the window. If the
last shot was in the window and tasted balanced (or no taste was given), the setting stays where it is.

### Public API (`@beanz/model`)

```ts
// faithful port (src/dialin.ts)
DEFAULTS: Readonly<DialInOptions>
normalisedTime(shot: LegacyShot, opts?): number | null
learnFromHistory(bags: readonly LegacyBag[], opts?): LearnedHistory
startingSetting(roast, history?, opts?): number
targetTime(taste, history?, opts?): number
fitBag<S>(shots: readonly S[], history?, opts?): BagFit<S> | null
predictTime(fit, setting: number): number
predictionLog(shots, history?, opts?): PredictionLogEntry[]
recommend(shots, history?, opts?): Recommendation | null
// machine adapter (src/machine-adapter.ts)
BARISTA_EXPRESS: MachineConfig
legacyOptionsForMachine(m: MachineConfig): { options: Partial<DialInOptions>; caveats: string[] }
machineConfigFromLegacyOptions(opts?): MachineConfig
toPredictionResult(rec: Recommendation, opts?): PredictionResult        // provisional range/confidence
startingPredictionResult(roast, history?, opts?): PredictionResult      // provisional
```

`MachineConfig` is a `Pick<Machine, …>` from `packages/shared`. It is imported **by relative path,
type-only** until `@beanz/shared` is added as a workspace dependency of `@beanz/model`.
`legacyOptionsForMachine` returns the identity for the Barista Express. For other scales it maps
dose, ratio, window and bounds, and scales `k`'s prior and the default start proportionally to the scale span. The
`caveats` list what is still Barista-Express-specific: integer rounding, step-unit priors and the inner-burr text.

### Known quirks in the legacy algorithm (kept as-is; flagged for Phase 1)

1. **Integer rounding everywhere.** `Math.round` with no step: wrong for half-step or stepless grinders.
   The out-of-range notes hard-code "inner burr … restart at 5". The channeling hint hard-codes `setting ≤ 3`.
2. **Unknown tastes count as "not OK"**: an in-window shot with any taste other than `balanced` (e.g. a future
   `great`) gets status `taste` with an unshifted target. `dialedSetting` uses a different rule (not sour/bitter).
3. **`status: 'dialed'` ignores the model.** It looks only at the last raw shot, so a lucky noisy or
   channeled-but-in-window shot freezes the setting. The aging drift is then never corrected until the time leaves the window.
4. **No noise scale in the Bayesian update.** Prior strengths are in step² and implicitly assume
   σ ≈ 1 s. `kEvidence` grows without bound, so the machine `k` never adapts to burr wear or a changed inner burr.
5. **Robust step on 2 points is inert.** A 2-shot line fits exactly, so a channeled 2nd shot fully sets
   the bag slope (it is only bounded by the prior and the clamps).
6. **`predictionLog` logs NaN** for a shot with a non-finite setting but a valid time.
7. **Roast lookups use plain object indexing.** In JS, `roast: 'toString'` throws and `roast: 'all'` is double-counted.
   The TS port guards against prototype keys and keeps the `'all'` behaviour (the only intentional difference, on input that can't happen in practice).
8. `preferredTime` is clamped into the window, so a user who genuinely likes 32 s can never get there.
   Balanced shots pulled at very different yields are all treated alike.
9. Start-per-roast uses the **last** good setting of a bag. With aging drift, that is later in the bag's life than a fresh bag's start.

---

## 2. Evaluation harness (`packages/model/src/eval/`)

`npm run eval -w @beanz/model [-- --seed N --users N]` prints the table below. It is deterministic
(mulberry32 PRNG). `test/equivalence.test.ts` also runs the closed-loop simulation with the legacy
JS and asserts identical trajectories.

### Simulator assumptions

| Quantity | Default | Source / uncertainty |
|---|---|---|
| Machine k (s per step) | U(2, 5) | README: owners report 2–4 s/step on the Barista Express. Widened to 5. "wide k" scenario: 1–8 |
| Bag k | k_machine·exp(N(0, 0.15)) | Assumption: roast/density change the slope a little. Unknown |
| Ideal setting | N(roast mean + machine offset, 1.0), truncated [1.5, 12] | Roast means 4/5/6 mirror the legacy offsets and Breville's "start at 5". Most bags dial in at 3–8. Machine offset N(0, 1.5) stands for unit calibration and inner-burr position. Both sds are guesses |
| Shot noise | σ = 1.0 s | Assumption for puck-prep variance from a careful home barista. "clean" 0.5 s, "noisy" 2 s |
| Channeling | 5 %, −5…−12 s | Assumption. "noisy" uses 15 % |
| Aging | −0.2 s per shot | Assumption. ~2 s over a 250 g bag (≈ 13 shots). Real drift is larger in the first days after roast (degassing) |
| Preferred time | U(26, 29) s | Inside the standard 25–30 s window |
| Taste | 70 % of shots tagged. Sour if channeled or < pref − 2.5 s, bitter if > pref + 2.5 s, else balanced | Simplified: taste follows time only |
| Yield | 36 ± N(0, 1.5) g, normalised exactly as the model does | Puts the yield-normalisation error at zero. Optimistic |
| User | Pulls exactly the recommended setting; first shot at `startingSetting` | Compliant user |

Metrics, all leave-future-out (a shot is predicted only from earlier shots in the bag and earlier bags):
**shots→dial-in** is the 1-based index of the first shot whose *observed* t36 is in 25–30 s (10-shot cap;
failures count as 11). **Time MAE** is |predicted − observed| t36 for shots 2+ ("true" = against the noise-free
time). **Setting MAE** is |pulled setting − continuous ideal setting|. Integer rounding alone puts a floor of
~0.25 under the setting MAE.

### Baseline: current model (seed 1, 200 users × 6 bags × 10 shots)

| scenario | bags | shots→dial-in mean | median | p90 | ≤3 shots | never | time MAE obs (s) | time MAE true (s) | setting MAE 1st | setting MAE 2–4 | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|---|---|---|
| realistic (default) | 1200 | 2.14 | 2.0 | 4.0 | 88% | 0% | 1.59 | 0.87 | 1.13 | 0.54 | 0.43 |
| clean (σ 0.5 s, no channeling, no aging) | 1200 | 1.89 | 2.0 | 3.0 | 95% | 0% | 0.54 | 0.32 | 1.12 | 0.41 | 0.34 |
| noisy (σ 2 s, 15 % channeling) | 1200 | 2.79 | 2.0 | 6.0 | 73% | 1% | 3.19 | 1.64 | 1.23 | 0.84 | 0.65 |
| wide k (1–8 s/step) | 1200 | 2.43 | 2.0 | 4.0 | 83% | 1% | 1.71 | 1.02 | 1.13 | 0.56 | 0.44 |
| realistic, 1st bag (no history) | 200 | 2.33 | 2.0 | 4.0 | 82% | 0% | 1.78 | 1.01 | 1.39 | 0.61 | 0.45 |
| realistic, bags 2–3 | 400 | 2.13 | 2.0 | 4.0 | 88% | 0% | 1.54 | 0.85 | 1.08 | 0.53 | 0.43 |
| realistic, bags 4+ | 600 | 2.08 | 2.0 | 3.1 | 90% | 0% | 1.56 | 0.84 | 1.08 | 0.53 | 0.42 |
| ablation: history off | 1200 | 2.46 | 2.0 | 4.0 | 81% | 0% | 1.69 | 0.98 | 1.37 | 0.63 | 0.48 |

A second seed with 1000 users gives realistic 2.14 / 1.59 s / 1.15 / 0.43, so the numbers are stable to about ±0.05.

**Reading.** On this simulated Barista Express the current model is already efficient: a median of 2 shots,
and about 88 % of bags in the window within 3 shots. Most of the remaining cost is **the first shot**
(setting MAE ≈ 1.1–1.4 steps ≈ 4 s). Cross-bag history cuts shots→dial-in by about 0.3 and the first-shot error by about 0.25 steps.
Time MAE sits near its noise floor (E|N(0, 1)| ≈ 0.8 s on top of model error ≈ 0.85 s). So the main remaining levers are
**(a) a better first shot** (bean features + similar bags) and **(b) robustness in noisy hands**. The p90 doubles in the noisy scenario.
Caveat: the simulator is built on the same linear model, so these numbers are optimistic. A replay harness for real logged shots comes with Phase 2 data.

---

## 3. Phase 1 / 4 plan

### 3.1 Per-machine scale normalisation (Phase 1)

- Internally use `u = (setting − scaleMin)/(scaleMax − scaleMin) ∈ [0, 1]`, so `k_u` is in **s per full scale**.
  The legacy prior (3 s/step × 15) becomes 45 s/scale. It is weak, and each machine learns its own `k_u` in `Machine.learnedParams`:
  ```json
  { "version": 1, "kU": 52.1, "kPrecision": 14.2, "preferredTime": 28.1, "balancedCount": 9,
    "startU": { "light": 0.2, "medium": 0.27 }, "featureOffsets": {...}, "updatedAt": "…" }
  ```
  Recompute it from shots whenever possible; the persisted copy is a cache and a cross-device seed.
- Output snapping: stepped → round to `scaleMin + n·step`. Stepless → keep 0.1 precision (display ≥ step).
  `scaleLabels` → index into labels. Out of range → suggest `secondaryAdjustment` by name, only if present.
- Use the machine's dose, ratio and window. Express the prior strengths and the robust cutoff in **seconds**, not steps, by
  adding an explicit noise σ (learned from residuals, prior 1.2 s) so the update is a proper normal–normal update.
- Let `kPrecision` decay (forgetting factor ≈ 0.98 per bag) so burr wear or an inner-burr change can be tracked.
  Changing `secondaryAdjustment.value` resets the start-setting prior (shift by an estimated offset per secondary step).

### 3.2 Bean-feature prior for the intercept (Phase 4)

The intercept is expressed as the **dial-in position** `u*` (where `t = target`), which is easier to share across beans than `a`:

```
u*_prior = u*_machine + Σ β_f · x_f        (β shrunk toward hand-set values, ridge on the user's own bags)
```

| Feature | Hand-set β (in Barista-Express steps, × 1/15 for u) | Why |
|---|---|---|
| roast: light … dark (5 levels) | −1, −0.5, 0, +0.5, +1 | Light roasts are denser and less soluble, so they need finer grinding (legacy offsets) |
| process natural / honey / anaerobic | −0.3 / −0.2 / −0.3 vs washed | Weak evidence. Starts small and is learned |
| altitude (per +500 m above 1500 m) | −0.3 | Denser beans grind finer. Weak; altitude is often missing |
| days since roast < 7 | +0.5 (slower, more erratic) and **noise σ ×1.5** | CO₂ restricts flow. Fresh beans are also less predictable |
| days since roast > 30 | −0.5 | Stale beans run faster |
| blend vs single origin | 0 (variance only) | Blends behave more like a medium roast; lower bean variance |
| decaf | −0.5 | Decaf beans are more porous and extract faster |

Learning: each finished bag gives a dialled-in `u*` (a fitted intercept, not just the last good setting).
Run a ridge regression of `u*` on features with the hand-set β as the ridge centre, λ ≈ 3 bags. Similar-bean retrieval (k-NN over
features, same roaster/origin weighted up) can replace the regression once a user has 10 or more bags. The eval must show a
reduction in first-shot setting MAE (baseline **1.13**) before it ships.

### 3.3 Feedback tags → updates (Phase 4/5)

Each shot carries `feedbackTags[]` and `rating?`. Time and yield are measured, so tags only adjust **the
target time**, **the shot's weight** or the **preference**. They never move the intercept directly; the measured time already does that.

| Tag | Target time (next shot, this bag) | Intercept / k fit | Shot weight | Long-term preference |
|---|---|---|---|---|
| `sour` | +2 s (as legacy), only if the time was ≥ window min. If fast, the time already explains it | – | 1 | Sour at t ≥ preferred → nudge preferred +0.5 s |
| `bitter` | −2 s, only if the time was ≤ window max | – | 1 | Bitter at t ≤ preferred → nudge −0.5 s |
| `harsh` | −1 s; if repeated with an in-window time, suggest a lower ratio or temperature (note) | – | 1 | weak −0.25 s |
| `watery` (thin) | +1.5 s, plus a note to consider a higher dose/ratio | – | 1 | weak +0.25 s |
| `too_fast` | 0. **Cross-check**: if the measured t ≥ window max, flag the inconsistency (likely a typo or stopped late) | – | 0.5 if contradicts | – |
| `too_slow` | 0. Cross-check, mirror image | – | 0.5 if contradicts | – |
| `channeling` | 0 | Time residual is not trusted | **0.2**, never used for `dialed` status | – |
| `great` | Status `dialed`: keep the setting | – | 1 | Add to the preferred-time estimate (like `balanced`) |
| rating 4–5 | as `great` if no negative tag | – | 1 | Preference sample weighted (rating − 3)/2 |
| rating 1–2 | Treat like the dominant negative tag. With no tag, take the direction from time vs window | – | 1 | – |

Conflicting tags (`sour` + `bitter`) cancel the target shift. Legacy `taste` maps as `sour → sour`, `bitter → bitter`,
`balanced → great` (same as the import contract).

### 3.4 Output

`PredictionResult`: `setting` snapped to the scale. `range` is the setting interval whose posterior-predictive time
stays inside the window. `confidence` = P(next shot lands in the window) from the posterior (σ_a, σ_k, noise). `reasons` gives the top 2–4
contributions (bean prior, last shot, k source, taste). The current `toPredictionResult` is a placeholder with hand-set confidence.

### 3.5 Other Phase-1 changes the eval suggests

1. **`dialed` should use the model, not just the last raw shot.** Keep the setting only if the *predicted* time at it is in the window
   and the shot wasn't channeled. This should cut p90 in the noisy scenario.
2. **Drift term:** a per-bag `a` slope over shot index (or days) with a strong prior (≈ −0.2 s per shot) instead of the fixed half-life of 2.
3. **Start from the fitted dial-in point** of past bags (intercept solved at the target), not the last good setting.

---

## 4. Label extraction fields (draft; schema and prompt land in `packages/model/src/extraction/` in Phase 3)

The vision model reads; it doesn't predict. Every field is nullable, with a per-field confidence of 0–1. Matches the
`Bean` contract where it overlaps. New fields are marked *new* and need a contract change.

| Field | Type | Why it matters to prediction |
|---|---|---|
| `roaster` | string | Roasters roast consistently, so it's a strong similar-bag key |
| `name` | string | Identity; detects a repeat purchase of the same coffee (reuse its dial-in) |
| `origin` | string (country) | Weak density/solubility proxy; similarity key |
| `region` | string | Similarity key |
| `altitudeM` | int (midpoint of range) | Bean density proxy. Higher grows denser and needs finer grinding |
| `altitudeRangeM` *new* | [int, int] | Keeps the uncertainty instead of only a midpoint |
| `variety` | string | Weak; similarity key |
| `process` | enum washed/natural/honey/anaerobic/wet_hulled/other | Solubility and flow differences; prior offset |
| `roastLevel` | enum light…dark | **Strongest feature** for the starting setting |
| `roastLevelEvidence` *new* | enum stated/inferred_from_notes/inferred_from_use | Lets the model trust a stated roast more than a guess |
| `roastDate` | YYYY-MM-DD | Days since roast at shot time: degassing → slower, noisier shots |
| `bestBeforeDate` *new* | YYYY-MM-DD | Fallback age proxy when there's no roast date (usually roast + 6–12 months) |
| `intendedUse` *new* | enum espresso/filter/omni/unknown | Filter roasts are usually lighter, so they grind finer and the shots are more sour |
| `isBlend` *new* | boolean | Blends dial in more predictably (lower bean variance) |
| `components` *new* | [{origin, process, pct}] | For blends: weighted features |
| `isDecaf` *new* | boolean | Decaf runs faster |
| `tastingNotes` | string[] | Weak roast-level proxy (fruity/floral → lighter; chocolate/nutty → darker) when the roast isn't stated |
| `netWeightG` *new* | int | Expected shots per bag; scales the aging drift per shot |
