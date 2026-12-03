# Beanz prediction model

Owner: `prediction-model`. Code: `packages/model` (`@beanz/model`). Pure TypeScript with no runtime
dependencies and no I/O. The same module runs in the browser for offline predictions and on the server.

Status: **Phase 1 (model v1.1)**. The default API (`predict`, `learnMachine`) is a new machine-parametrised
Bayesian engine (§3), adopted on the evidence in §4. The faithful port of `legacy/src/dialin.js` is still
exported unchanged (top level and as the `legacy` namespace), and the Phase 0 baseline table (§2) is unchanged.

**Decision (Phase 1):** adopt **v1.1 with the linear time form** (candidate C). It beats the legacy baseline on every
scenario and grinder, on both the realistic and the linear truth. The **log-time form is not adopted**. Inside the same
engine it is slightly worse than linear on every scenario, *including a world whose true curve is fully log-linear*.
In the legacy machinery it is a wash (§4.5). It stays available as `form: 'log'`.

---

## 1. The legacy model (Phase 0 port; still exported, also as `legacy`)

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

### Known quirks in the legacy algorithm (kept as-is in the port; v1.1 status in §3.8)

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

## 2. Evaluation harness and the Phase 0 baseline (`packages/model/src/eval/`)

`npm run eval -w @beanz/model [-- --seed N --users N --compare-users N --no-compare]` prints the table below first. It is unchanged since Phase 0, and `e2e/model/model.spec.ts` guards it. The Phase 1 comparison (§4) follows it. It is deterministic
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

## 3. Model v1.1 (Phase 1, default API)

Code: `src/engine.ts` (engine), `src/scale.ts` (any grind scale), `src/feedback.ts` (tags → signals),
`src/bean-prior.ts` (hand-set feature prior), `src/linalg.ts`. Pure TypeScript, deterministic, no clock: pass
`asOf` (or shots with `pulledAt`) for bean age.

### 3.1 Model

Every setting is normalised to `u = (setting − scaleMin)/(scaleMax − scaleMin)` (0 = finest). Shot time is normalised
to the target yield as in legacy (`t36`, delay 6 s), then

```
y = a_j − b·u + ε          y = t36 (form 'linear', default) or ln(t36 − δ) (form 'log', δ = 6 s)
a_j = a_0 + d·j + random walk (sd 0.3 s per shot)      d = drift per shot (beans age; prior −0.2 s, learned)
b   = sensitivity in s per full scale (prior 45 = legacy 3 s/step × 15; sd 50 %), per machine; bag b ~ N(b_machine, (0.2·b)²)
ε   ~ N(0, σ²/w)           σ learned from residuals (prior 1.2 s, 8 pseudo-shots); w from feedback (§3.5)
```

**Machine level (`learnMachine`)**, from all past bags on the machine: each bag gets a robust (Huber, 2-pass) Bayesian
fit of (a₀, b, d). The machine slope pools each bag's *data-only* slope information (Schur complement, so beans don't
bias it) with per-bag variance τ², old bags forgotten by 0.98 per bag (burr wear, inner-burr changes). σ is pooled from
residuals and d from each bag's drift information. Each bag's **fitted dial-in point** `u* = (a₀ − y_pref)/b` (at its
first shot, minus its bean-feature offset, corrected for any inner-burr move) feeds a normal model of where this machine
dials in: mean (prior u = 4/15, i.e. "5" on the Barista Express, sd 1.5 steps), bag-to-bag sd (prior 1 step, learned)
and shrunk per-roast corrections. Preferred time: shrinkage mean of preference samples (§3.5), 3 pseudo-shots at the
window midpoint, clamped to the window.

**This bag (`predict`)**: prior on (a, b) from the start distribution `u* ~ N(μ + bean offset, var)` and the machine
slope (moment-matched, so a and b are correlated). All of this bag's shots are fitted **jointly** (IRLS, Huber c = 2.5,
older shots shifted by the drift and given q per shot of extra variance), so an outlier is judged against all shots,
not just the ones before it. If the data imply a non-positive slope (one far-off shot), the machine slope is kept and
the miss goes into the intercept. Next setting: `u = (a_next − y_target)/b`, **capped at ±4 Barista-Express steps**
(4/15 of the scale) from the last shot, snapped to the machine.

**Shots without a yield** (the web form makes yield optional; TEST_REPORT bug 1): a shot with a valid time but no
yield is not dropped. Its yield is assumed to be dose × ratio, so its raw time is used as t36 (`engineShotTime`;
legacy `normalisedShotTime` still returns null), and its fit weight is multiplied by `noYieldWeight` = **0.5**. Why 0.5:
a shot stopped by eye or by a volumetric button lands within roughly ±5 % of the target yield, which at ~30 s is about
±1.2 s of t36 error, the same size as σ; doubling the variance halves the weight. It counts in `shotsUsed`, drives
the status like any other shot, and the reasons say the yield was assumed (last shot) or how many earlier shots had
it assumed. This also applies to past bags in `learnMachine`. The simulator always logs yields, so §4 is unchanged.

**Dialed rule (model-based):** keep the setting only if the last shot was in the window, wasn't tagged channeling, had
no negative taste, **and** the model predicts the window there for the next shot. **Unstick:** if the last two clean
shots at the current setting missed on the same side and the model would stay, move one resolution step.

### 3.2 Any machine

`MachineInput = MachineConfig & { scaleLabels?, learnedParams? }`. `MachineConfig` is `Pick<Machine, 'scaleMin' |
'scaleMax' | 'step' | 'stepped' | 'defaultDose' | 'defaultRatio' | 'targetTimeMin' | 'targetTimeMax' |
'secondaryAdjustment'>`, so a contract `Machine` can be passed as is. Uses the machine's dose, ratio and window.
Stepped scales snap to `scaleMin + n·step`; **stepless scales snap to step/2** (half a marking). Labels via
`settingLabel`. When the exact setting is beyond the scale, the reasons suggest moving the `secondaryAdjustment`
(by its name) finer/coarser, only if the machine has one; otherwise a dose hint. An inner-burr move since the
params were learned shifts the start by 1.5 steps per inner step (finer inner → coarser outer) and widens it (a re-zero,
research §6.0 item 6).

`BARISTA_EXPRESS` (in `src/machine-adapter.ts`) is **derived from `BARISTA_EXPRESS_PRESET` in
`packages/shared/src/presets.ts`** (1–16 stepped, inner burr 1–10 at 5, 18 g, 1:2, 25–30 s). A test checks it still
equals the legacy defaults.

### 3.3 Output: `PredictionResult` (data-driven)

- `setting`: snapped recommendation. `exactSetting` (extra field): unsnapped, may lie outside the scale.
- `range`: **80 % credible interval of the ideal setting** (delta method on the posterior of (a, b)), snapped
  outward and widened to include `setting`.
- `confidence`: **P(next shot's t36 lands in the target window)** at `setting`, from the posterior predictive (parameter
  uncertainty + σ). Typical values: a new bag ≈ 0.3; dialled in ≈ 0.7.
- `expectedTime`: posterior-predictive t36 at `setting`.
- `reasons`: most important first: the last shot vs the target (or the start source), taste-driven target change,
  sensitivity ("About 3.1 s per step near the target (learned from 4 bags on this machine)"), edge-of-scale /
  inner-burr advice, dose and yield hints, feedback notes.
- Extra fields: `status` (`start | dialed | fast | slow | taste`), `targetTime`, `secondsPerStep`, `shotsUsed`.

### 3.4 Bean-feature prior (hand-set; research §6.0/§6.1)

Offsets in Barista-Express steps (÷ 15 for u), negative = finer. Means and sds add.

| feature | mean | sd | note |
|---|---|---|---|
| roast light / medium-light / medium / medium-dark / dark | −1 / −0.5 / 0 / +0.5 / +1 | 1.5 / 0.75 / 0 / 0.75 / 1.5 | widened to 1.5 steps per research; unknown roast: 0 ± 1 |
| process natural / honey / anaerobic / wet-hulled / other / washed | +0.3 / +0.15 / 0 / 0 / 0 / 0 | 0.5 (washed 0.25) | sign is folklore; small prior |
| decaf | 0 | 1 | sources contradict |
| altitude, per 500 m above 1500 m | −0.2 | 0.3 | |
| freshness (days since roast) | 0 | 1.5 × CO₂(roast) × exp(−days/14), CO₂ = 0.5/0.75/1/1.4/1.85 | sign unknown; noise ×1.5 under 7 days |
| older than 30 days | −0.5 | 0.5 | |
| `frozen` (hook; not on the label) | −1 | 0.5 | research §6.0 item 7 |

Per-roast corrections are learned from the user's bags (shrunk with 2 pseudo-bags). The full ridge regression on
features is Phase 4 (§5.2).

### 3.5 Feedback mapping (`interpretFeedback`)

Taste is noisy (research §6.5), so tags move the **target** by less than legacy's ±2 s, never the intercept: the
measured time already does that.

| input | next target (this bag) | shot weight in the fit | preference sample | other |
|---|---|---|---|---|
| `sour` | +1.5 s, only if t36 ≥ window min | 1 | (t36 + 1.5, w 0.25) | |
| `bitter` | −1.5 s, only if t36 ≤ window max | 1 | (t36 − 1.5, w 0.25) | |
| `sour` + `bitter` | 0 (cancel) | 1 | – | note: uneven extraction, check puck prep |
| `harsh` | −1 s if not slow | 1 | – | note if in the window: shorter ratio / lower temperature |
| `watery` | +1 s if not fast | 1 | – | note: higher dose / shorter ratio |
| `too_fast` / `too_slow` | 0 | **0.5 if it contradicts the measured time** | – | note: check time/yield entry |
| `channeling` | 0 | **0.2** (option: 0) | – | never "dialed"; reason asks to check puck prep |
| `great` | keep (eligible for "dialed") | 1 | (t36, w 1) | |
| rating 4–5, no negative tag | as `great` | 1 | (t36, w (rating − 3)/2) | |
| rating 1–2, no tag | not ok (not "dialed"); direction from time | 1 | – | |

Total target shift is capped at ±2 s; the target is clamped to the window.

### 3.6 Public API (`@beanz/model`)

```ts
// v1.1 (default)
predict(machine: MachineInput, bagShots: readonly ShotInput[], history?: EngineHistory,
        bean?: BeanFeatures | null, opts?: EngineOptionsInput): Prediction       // Prediction extends PredictionResult
learnMachine(machine: MachineInput, bags: readonly PastBag[], opts?): LearnedParams // → Machine.learnedParams
parseLearnedParams(raw: unknown, opts?): LearnedParams | null                      // null = recompute
resolveLearned(machine, history: EngineHistory, opts?): LearnedParams
expectedTimeAt(machine, bagShots, setting, history?, bean?, opts?): number         // eval / UI "what if"
normalisedShotTime(shot: ShotInput, ratio: number, flowDelay = 6): number | null
engineShotTime(shot, ratio, flowDelay = 6): { t, yieldAssumed } | null           // no yield → raw time, assumed
interpretFeedback(shot: { feedbackTags?, rating? }, t36: number | null, window: { min, max }, opts?): ShotSignal
beanPrior(bean?: BeanFeatures | null, asOf?: string | null): FeaturePrior;   daysSince(roastDate, isoTimestamp)
toU, fromU, resolution, stepsPerScale, snapSetting, snapDown, snapUp, settingLabel   // scale helpers
ENGINE_DEFAULTS, FEEDBACK_DEFAULTS, ROAST_EFFECT, PROCESS_EFFECT, ROAST_CO2, BARISTA_EXPRESS

type ShotInput = Pick<Shot, 'grindSetting' | 'doseG'> & Partial<Pick<Shot, 'yieldG' | 'timeS' | 'rating' | 'pulledAt'>>
                 & { feedbackTags?: readonly FeedbackTag[] | null }      // a contract Shot satisfies it
type PastBag = { shots: readonly ShotInput[]; bean?: BeanFeatures | null; secondaryValue?: number | null }
type EngineHistory = LearnedParams | readonly PastBag[] | null | undefined  // null → machine.learnedParams → defaults
type BeanFeatures = Partial<Pick<Bean, 'roastLevel' | 'process' | 'altitudeM' | 'roastDate'>>
                    & { isDecaf?, daysSinceRoast?, frozen? }

// legacy (unchanged Phase 0 port; also `import { legacy } from '@beanz/model'`)
recommend, fitBag, learnFromHistory, startingSetting, targetTime, predictTime, predictionLog, normalisedTime, DEFAULTS,
legacyOptionsForMachine, machineConfigFromLegacyOptions, toPredictionResult, startingPredictionResult
```

Usage: `predict(machine, shotsOfThisBag, pastBagsOnThisMachine, bean)`. Pass past bags (oldest first) when you have
them; that recomputes the params (cheap: about 3 ms for 30 bags). Persist `learnMachine(...)` into
`machines.learnedParams` after each shot or bag so other devices and the offline app start from it.

### 3.7 `Machine.learnedParams` schema (version 1)

```jsonc
{
  "version": 1, "model": "beanz-v1.1",
  "form": "linear",            // 'linear' | 'log'; params from another form are ignored (recomputed)
  "delta": 6,                  // s; log-form offset the y units refer to
  "slope": { "mean": 47.2, "var": 31.0 },   // b: y units per FULL scale (linear: s per full scale), posterior
  "noiseSd": 1.31,             // σ, y units
  "driftPerShot": -0.18,       // y units per shot
  "start": {
    "meanU": 0.29, "varU": 0.0011,          // machine dial-in position (u), medium-roast equivalent, posterior
    "bagSdU": 0.064,                         // bag-to-bag sd of the dial-in position (u)
    "roastAdjU": { "light": -0.01, "dark": 0.02 }   // learned corrections to the hand-set roast offsets (u)
  },
  "preferredTime": 27.9, "preferenceWeight": 6.5,   // s (clamped to the window); evidence behind it
  "secondaryValue": 5,          // secondaryAdjustment.value when learned (null if none)
  "bagCount": 6, "shotCount": 41, "slopeBags": 5
}
```

All values are in **normalised units (u)**, so the shape is machine-independent and could seed a cross-machine prior
later. It is a cache: recompute from shots whenever possible. `parseLearnedParams` returns null (→ recompute or
defaults) for any other `version`, `model`, `form` or `delta`, or malformed numbers. No timestamps are stored (the
model has no clock); the API can add `updatedAt` next to it if needed.

### 3.8 Legacy quirks (§1) in v1.1

1 fixed (machine step / stepless snapping; inner-burr text only when present; no hard-coded "≤ 3" channeling hint) ·
2 fixed (contract tags; `great`/rating) · 3 fixed (model-based dialed rule) · 4 fixed (explicit σ, forgetting 0.98) ·
5 improved (joint robust fit + slope bounds; 2 shots still can't identify an outlier, so a `channeling` tag matters) ·
6 n/a (no NaN logging; invalid shots are skipped) · 7 fixed (typed roast lookups) · 8 kept (preference clamped to the
window; the window is per machine and user-editable) · 9 fixed (start from every bag's fitted dial-in point at its first
shot).

## 4. Phase 1 evaluation: candidates × truths × grinders

`npm run eval -w @beanz/model` (seed 1, 200 users × 6 bags × 10 shots per scenario, ≈ 40 s). Code: `src/eval/world.ts`
(simulator), `src/eval/candidates.ts`, `src/eval/compare.ts`. All candidates face the **same world** (common random
numbers: every shot draws the same random numbers whatever the model does), so differences are paired. Setting errors
are in **Barista-Express-equivalent steps** (1/15 of the scale) on every grinder so the rows are comparable.
Seeds 2 and 3 (300 users) reproduce the ordering A/B > D > C on shots→dial-in (C: 1.95–1.99 linear, 2.10 realistic,
2.66–2.68 noisy, vs A: 2.09–2.15, 2.33–2.34, 2.94–2.96).

### 4.1 Simulator (`src/eval/world.ts`)

The world lives on the normalised scale u, so the same physics runs on any grinder; the user pulls the model's setting
snapped to the machine (10 % of shots one step off in the realistic world).

| | linear truth (continuity) | realistic truth (GRIND_SCIENCE §6.0/§6.3, second pass) |
|---|---|---|
| curve | `t = a − k·u` | blend `(1−c)·[t* − k(u−u*)] + c·[δ + (t*−δ)·exp(−β(u−u*))]`, β = k/(t*−δ), **c ~ U(0, 1) per machine** (Cameron linear … Smrke convex); scenarios with c = 0 and c = 1; optional **cliff**: finer than u* − 3 steps the time rises to a 60–70 s plateau with 2× noise |
| k at target | U(2, 5) s/step × exp(N(0, 0.15)) per bag | same (owners report ~3 s/step) |
| noise | σ = 1 s | multiplicative CV ~ U(4, 6) % → 2× at 3 steps finer, + 0.5 s; ×1.5 under 7 days from roast |
| channeling | 5 %, −5…−12 s | 3 % at the ideal → 15 % at 3 steps finer (cap 35 %), runs 15–40 % fast; 40 % tagged `channeling`, 30 % tasted sour+bitter |
| beans | roast 3 levels, ideal 4/5/6 + N(0, 1) + machine offset N(0, 1.5) | 5 roast levels: true effect = legacy offsets × N(1, 0.5), **sign wrong 10 %**; natural N(+0.3, 0.5), honey N(0.15, 0.5), anaerobic N(0, 0.5), decaf N(0, 1), altitude N(−0.2, 0.3)/500 m above 1500 m (per user); bag idiosyncrasy 0.8 step |
| freshness / aging | −0.2 s per shot | roast-dependent CO₂ effect A·r·exp(−days/τ), A ~ U(0.5, 1.5) steps, r = 0.5/0.75/1/1.4/1.85, τ ~ U(7, 21) d, **sign ± per user**; plus slow drift 0.05–0.3 s/shot; 0.7 days per shot |
| taste | sour < pref − 2.5 s, bitter > pref + 2.5 s, else great; 70 % reported | preference clusters **57 %** N(27, 0.8) / **43 %** N(28.5, 1.2) s; perceived with noise; 70 % report; **20 % sour↔bitter confusion**; rating 50 % |
| yield | normalisation exact | user stops at 36 ± 1.5 g; flow not linear in time (exponent 1.15), so normalisation is slightly wrong |
| inner burr | – | scenario: from bag 4 the inner burr moves one step finer (machine value 5 → 4) and the dial-in jumps N(+1.5, 0.5) steps |

### 4.2 Candidates

| | machinery | time form | what it tests |
|---|---|---|---|
| **A** | legacy port (exact) | linear | baseline |
| **B** | legacy machinery on `ln(t36 − 6)` (`src/eval/legacy-transform.ts`; identity transform is tested equal to the port) | log | the functional form alone |
| **C** | v1.1 engine (§3) | linear | the Phase 0 recommendations (noise σ, forgetting, model-based "dialed", joint robust fit, data-driven start, step cap, unstick) |
| **D** | v1.1 engine | log | form inside the new machinery |
| C1–C4 | C minus one change each | linear | ablations (§4.4) |

### 4.3 Results (A–D on every scenario)

**Barista Express · linear truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.17 | 2.0 | 4.0 | 87% | 0% | 1.61 | 1.21 | 0.43 |
| B legacy machinery, log-time | 2.24 | 2.0 | 4.0 | 85% | 0% | 1.71 | 1.21 | 0.45 |
| **C v1.1 linear (adopted)** | 1.97 | 2.0 | 3.0 | 91% | 0% | 1.54 | 1.08 | 0.38 |
| D v1.1 log-time | 2.02 | 2.0 | 4.0 | 90% | 0% | 1.64 | 1.08 | 0.40 |

**Barista Express · realistic truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.26 | 2.0 | 4.0 | 84% | 0% | 1.98 | 1.29 | 0.61 |
| B legacy machinery, log-time | 2.24 | 2.0 | 4.0 | 84% | 0% | 2.00 | 1.29 | 0.60 |
| **C v1.1 linear (adopted)** | 2.09 | 2.0 | 4.0 | 89% | 0% | 1.86 | 1.16 | 0.51 |
| D v1.1 log-time | 2.13 | 2.0 | 4.0 | 88% | 0% | 1.90 | 1.16 | 0.52 |

**Barista Express · realistic, 1st bag only**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.34 | 2.0 | 4.0 | 83% | 0% | 2.04 | 1.67 | 0.65 |
| B legacy machinery, log-time | 2.35 | 2.0 | 4.0 | 81% | 0% | 2.05 | 1.67 | 0.64 |
| **C v1.1 linear (adopted)** | 2.31 | 2.0 | 4.0 | 87% | 1% | 1.96 | 1.67 | 0.56 |
| D v1.1 log-time | 2.29 | 2.0 | 4.0 | 86% | 1% | 1.98 | 1.67 | 0.56 |

**Barista Express · realistic, fully log-linear curve (c = 1)**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.33 | 2.0 | 4.0 | 82% | 0% | 2.00 | 1.30 | 0.62 |
| B legacy machinery, log-time | 2.24 | 2.0 | 4.0 | 84% | 0% | 1.97 | 1.30 | 0.60 |
| **C v1.1 linear (adopted)** | 2.10 | 2.0 | 4.0 | 88% | 0% | 1.86 | 1.16 | 0.51 |
| D v1.1 log-time | 2.14 | 2.0 | 4.0 | 88% | 0% | 1.88 | 1.16 | 0.51 |

**Barista Express · realistic, fully linear curve (c = 0)**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.25 | 2.0 | 4.0 | 84% | 0% | 1.98 | 1.30 | 0.60 |
| B legacy machinery, log-time | 2.22 | 2.0 | 4.0 | 84% | 0% | 2.05 | 1.30 | 0.61 |
| **C v1.1 linear (adopted)** | 2.10 | 2.0 | 4.0 | 88% | 0% | 1.87 | 1.15 | 0.52 |
| D v1.1 log-time | 2.14 | 2.0 | 4.0 | 88% | 0% | 1.94 | 1.17 | 0.53 |

**Barista Express · realistic + cliff (clogging plateau)**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.31 | 2.0 | 4.0 | 83% | 0% | 2.03 | 1.29 | 0.61 |
| B legacy machinery, log-time | 2.23 | 2.0 | 4.0 | 84% | 0% | 2.01 | 1.29 | 0.59 |
| **C v1.1 linear (adopted)** | 2.10 | 2.0 | 4.0 | 89% | 0% | 1.87 | 1.16 | 0.51 |
| D v1.1 log-time | 2.12 | 2.0 | 4.0 | 88% | 0% | 1.90 | 1.16 | 0.51 |

**Barista Express · realistic, noisy (CV and channeling ×2)**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.94 | 2.0 | 6.0 | 69% | 1% | 3.68 | 1.34 | 0.84 |
| B legacy machinery, log-time | 2.88 | 2.0 | 6.0 | 70% | 1% | 3.78 | 1.34 | 0.83 |
| **C v1.1 linear (adopted)** | 2.76 | 2.0 | 5.0 | 72% | 1% | 3.44 | 1.21 | 0.69 |
| D v1.1 log-time | 2.86 | 2.0 | 6.0 | 71% | 1% | 3.60 | 1.22 | 0.72 |

**Barista Express · realistic, inner burr re-zeroed from bag 4**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.43 | 2.0 | 4.0 | 80% | 0% | 2.06 | 1.56 | 0.64 |
| B legacy machinery, log-time | 2.36 | 2.0 | 4.0 | 82% | 0% | 2.05 | 1.57 | 0.63 |
| **C v1.1 linear (adopted)** | 2.16 | 2.0 | 4.0 | 87% | 0% | 1.88 | 1.20 | 0.52 |
| D v1.1 log-time | 2.16 | 2.0 | 4.0 | 87% | 0% | 1.92 | 1.20 | 0.52 |

**Stepless 0–40 · linear truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.10 | 2.0 | 4.0 | 89% | 0% | 1.66 | 1.28 | 0.42 |
| B legacy machinery, log-time | 2.15 | 2.0 | 4.0 | 88% | 0% | 1.75 | 1.27 | 0.42 |
| **C v1.1 linear (adopted)** | 1.91 | 2.0 | 3.0 | 93% | 0% | 1.53 | 1.07 | 0.33 |
| D v1.1 log-time | 2.02 | 2.0 | 3.0 | 91% | 0% | 1.63 | 1.07 | 0.36 |

**Stepless 0–40 · realistic truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.24 | 2.0 | 4.0 | 84% | 0% | 2.01 | 1.29 | 0.53 |
| B legacy machinery, log-time | 2.19 | 2.0 | 4.0 | 85% | 0% | 2.01 | 1.29 | 0.51 |
| **C v1.1 linear (adopted)** | 2.00 | 2.0 | 3.0 | 91% | 0% | 1.79 | 1.14 | 0.39 |
| D v1.1 log-time | 2.05 | 2.0 | 3.0 | 90% | 0% | 1.83 | 1.14 | 0.39 |

**Stepped 1–30 · linear truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.10 | 2.0 | 4.0 | 89% | 0% | 1.63 | 1.24 | 0.41 |
| B legacy machinery, log-time | 2.16 | 2.0 | 4.0 | 88% | 0% | 1.73 | 1.25 | 0.43 |
| **C v1.1 linear (adopted)** | 1.89 | 2.0 | 3.0 | 93% | 0% | 1.53 | 1.07 | 0.34 |
| D v1.1 log-time | 2.01 | 2.0 | 3.0 | 91% | 0% | 1.63 | 1.08 | 0.36 |

**Stepped 1–30 · realistic truth**

| candidate | shots→dial-in mean | median | p90 | ≤3 shots | never | next-shot time MAE (s) | 1st-shot setting MAE | setting MAE 2+ |
|---|---|---|---|---|---|---|---|---|
| A legacy linear (baseline) | 2.25 | 2.0 | 4.0 | 84% | 0% | 2.01 | 1.30 | 0.55 |
| B legacy machinery, log-time | 2.19 | 2.0 | 4.0 | 85% | 0% | 2.01 | 1.28 | 0.54 |
| **C v1.1 linear (adopted)** | 2.02 | 2.0 | 3.0 | 90% | 0% | 1.80 | 1.14 | 0.43 |
| D v1.1 log-time | 2.04 | 2.0 | 4.0 | 90% | 0% | 1.85 | 1.14 | 0.43 |

### 4.4 Ablations of C (Barista Express)

| candidate | scenario | shots→dial-in mean | p90 | ≤3 shots | next-shot time MAE (s) | setting MAE 2–4 |
|---|---|---|---|---|---|---|
| C v1.1 linear (adopted) | linear truth | 1.97 | 3.0 | 91% | 1.54 | 0.46 |
| C1 = C with the legacy dialed rule | linear truth | 1.97 | 3.0 | 91% | 1.55 | 0.46 |
| C2 = C, skip channeled shots | linear truth | 1.97 | 3.0 | 91% | 1.54 | 0.46 |
| C3 = C, fixed σ, no forgetting | linear truth | 1.96 | 3.0 | 92% | 1.53 | 0.46 |
| C4 = C, no ±4-step cap | linear truth | 1.98 | 3.0 | 91% | 1.55 | 0.46 |
| C v1.1 linear (adopted) | realistic truth | 2.09 | 4.0 | 89% | 1.86 | 0.60 |
| C1 = C with the legacy dialed rule | realistic truth | 2.10 | 4.0 | 88% | 1.85 | 0.60 |
| C2 = C, skip channeled shots | realistic truth | 2.09 | 4.0 | 89% | 1.85 | 0.59 |
| C3 = C, fixed σ, no forgetting | realistic truth | 2.09 | 4.0 | 89% | 1.86 | 0.60 |
| C4 = C, no ±4-step cap | realistic truth | 2.09 | 4.0 | 88% | 1.86 | 0.61 |
| C v1.1 linear (adopted) | realistic, noisy (CV and channeling ×2) | 2.76 | 5.0 | 72% | 3.44 | 0.85 |
| C1 = C with the legacy dialed rule | realistic, noisy (CV and channeling ×2) | 2.77 | 5.0 | 72% | 3.43 | 0.85 |
| C2 = C, skip channeled shots | realistic, noisy (CV and channeling ×2) | 2.77 | 5.0 | 72% | 3.43 | 0.85 |
| C3 = C, fixed σ, no forgetting | realistic, noisy (CV and channeling ×2) | 2.79 | 5.0 | 71% | 3.56 | 0.88 |
| C4 = C, no ±4-step cap | realistic, noisy (CV and channeling ×2) | 2.79 | 5.0 | 72% | 3.44 | 0.87 |
| C v1.1 linear (adopted) | realistic, 1st bag only | 2.31 | 4.0 | 87% | 1.96 | 0.69 |
| C1 = C with the legacy dialed rule | realistic, 1st bag only | 2.31 | 4.0 | 87% | 1.96 | 0.69 |
| C2 = C, skip channeled shots | realistic, 1st bag only | 2.31 | 4.0 | 88% | 1.97 | 0.69 |
| C3 = C, fixed σ, no forgetting | realistic, 1st bag only | 2.31 | 4.0 | 87% | 1.96 | 0.69 |
| C4 = C, no ±4-step cap | realistic, 1st bag only | 2.31 | 4.0 | 86% | 1.98 | 0.74 |
| C v1.1 linear (adopted) | realistic + cliff (clogging plateau) | 2.10 | 4.0 | 89% | 1.87 | 0.59 |
| C1 = C with the legacy dialed rule | realistic + cliff (clogging plateau) | 2.10 | 4.0 | 88% | 1.86 | 0.59 |
| C2 = C, skip channeled shots | realistic + cliff (clogging plateau) | 2.09 | 4.0 | 89% | 1.86 | 0.58 |
| C3 = C, fixed σ, no forgetting | realistic + cliff (clogging plateau) | 2.08 | 4.0 | 89% | 1.87 | 0.58 |
| C4 = C, no ±4-step cap | realistic + cliff (clogging plateau) | 2.12 | 4.0 | 88% | 1.88 | 0.62 |

Reading: individually, the model-based "dialed" rule, skipping channeled shots and the ±4-step cap are each within
noise on these worlds (the cap helps a little on the first bag and the cliff: setting MAE 2–4 0.69 vs 0.74). The learned
noise σ matters in noisy hands (time MAE 3.44 vs 3.56, shots 2.76 vs 2.79). Most of the gain over A comes from the
structure itself: the joint robust fit of all of this bag's shots (instead of a recency-weighted anchor), the explicit
drift, the slope pooled with per-bag variance, and the **start learned from every past bag's fitted dial-in point**
(first-shot setting MAE 1.16 vs 1.29 realistic, 1.20 vs 1.56 after an inner-burr change). Two engineering fixes found by
the eval are in C: an early channeled shot made a sequential (Kalman) filter "sticky", so the fit is now joint IRLS
(never-dialled 1–3 % → 0 %); and a rounding dead-zone (two misses at one setting, model stays) is broken by the
unstick rule (linear-truth never-dialled 0.6 % → 0.0 %, mean −0.05).

### 4.5 Decision

Rule (manager): adopt only if better on realistic truth **and** not meaningfully worse on linear truth.

- **C (v1.1 linear) is adopted.** Barista Express realistic: shots→dial-in 2.26 → **2.09**, ≤3 shots 84 → **89 %**,
  first-shot setting MAE 1.29 → **1.16**, next-shot time MAE 1.98 → **1.86 s**. Linear truth: 2.17 → **1.97**, 87 → 91 %.
  Noisy: 2.94 → 2.76, p90 6 → 5. Same direction on the stepless 0–40 (2.24 → 2.00) and stepped 1–30 (2.25 → 2.02) grinders.
- **Log-time is not adopted.** D is worse than C everywhere (realistic 2.13 vs 2.09; linear 2.02 vs 1.97; noisy 2.86 vs
  2.76), and even on a fully log-linear world it doesn't win (2.14 vs 2.10). B vs A is a wash on realistic (2.24 vs
  2.26) and worse on linear (2.24 vs 2.17). The reason: within the ±4-step corrections the model actually makes, the
  curve is close to linear (§6.2 of the research), so the log form's advantage only shows on far misses, which the
  step cap and the next shot handle anyway, while its multiplicative noise model costs accuracy near the target.
  Revisit with the owner's real shots (the replay harness, Phase 2).
- Caveats: the simulator is still our own construction; the c = 1 world and the cliff are where it is furthest from
  linear, and C holds there. Real-data replay is the next validation step.

## 5. Phase 4 plan (from Phase 0; parts done in v1.1 are marked)

### 5.1 Per-machine scale normalisation (**done in v1.1**, §3)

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

### 5.2 Bean-feature prior for the intercept (Phase 4; v1.1 has the hand-set part, §3.4, whose values supersede the table below)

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

### 5.3 Feedback tags → updates (**superseded by §3.5**)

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

### 5.4 Output (**done in v1.1**, §3.3)

`PredictionResult`: `setting` snapped to the scale. `range` is the setting interval whose posterior-predictive time
stays inside the window. `confidence` = P(next shot lands in the window) from the posterior (σ_a, σ_k, noise). `reasons` gives the top 2–4
contributions (bean prior, last shot, k source, taste). The current `toPredictionResult` is a placeholder with hand-set confidence.

### 5.5 Other Phase-1 changes the eval suggested (**done in v1.1**; ablations in §4.4)

1. **`dialed` should use the model, not just the last raw shot.** Keep the setting only if the *predicted* time at it is in the window
   and the shot wasn't channeled. This should cut p90 in the noisy scenario.
2. **Drift term:** a per-bag `a` slope over shot index (or days) with a strong prior (≈ −0.2 s per shot) instead of the fixed half-life of 2.
3. **Start from the fitted dial-in point** of past bags (intercept solved at the target), not the last good setting.

---

## 6. Label extraction fields (draft below; **Extraction v1** shipped in Phase 3, §6.1)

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

### 6.1 Extraction v1 (Phase 3, `packages/model/src/extraction/`)

`import { BEAN_EXTRACTION } from '@beanz/model'` gives exactly
`{ version: 1, jsonSchema, systemPrompt, userPrompt, normalise(raw, { today? }) }`.

**Backend wiring.** Send `systemPrompt` (static, cacheable), the image and `userPrompt` with `{{today}}` replaced by the
server date (`YYYY-MM-DD`). Use `jsonSchema` as a strict tool `input_schema` or as `output_config.format` (plain types,
`enum`, `anyOf`, every property required, `additionalProperties: false`, no `$ref`, no numeric or string constraints; the
ranges are enforced in `normalise`). Pass the result to `normalise(raw, { today })`; it also accepts the JSON string.
`ExtractionValidationError` (exported) is thrown only for a broken envelope (not an object, `isCoffeeBag` or `fields`
missing): map it to 502 `upstream_error`. Then `ScanResponse = { profile, confidence, mode: 'claude', warnings }` straight from the result.

**Raw shape.** `{ isCoffeeBag, unreadable: reason[], labelLanguage, fields }`. Each of the 19 fields is
`{ value, confidence 0–1, evidence }`, where `evidence` quotes the label text verbatim (original language) plus a short note when
translated or derived. Enum fields use `"unknown"` and the other fields use `null` when the value isn't printed. The prompt forbids guessing: no
fields filled from general knowledge of a roaster, region or name. Roast level comes only from roast words, a printed colour
descriptor or roast scale, or a roast-degree number, and `roastLevel.basis` records which (`stated` / `colour_or_scale` /
`roast_degree` / `none`). Dates are read in the label's locale. The most recent reading not after `today` is chosen, and a
single unlabelled date goes to best-before if it is in the future. The prompt never copies or computes one date from the other.

**`normalise` rules.** It validates against `jsonSchema` (a small built-in validator: no dependencies) and coerces
`"medium-light"` to `medium_light`. A malformed field becomes empty with a warning, so the rest of the scan survives. It clamps
confidences to [0, 1]. For altitude it converts ft to m, swaps min > max, reads an "m" value above 5000 as feet (confidence ≤ 0.5),
and drops anything that is still above 5000 m. It **rejects roast dates after `today`**, flags roast dates more than 2 years old
and a best-before that isn't after the roast date (confidence ≤ 0.5), and warns when the best-before has passed. A roast level
with `basis: none` is capped at 0.5. When the roast level is unknown but an Agtron or Colorette number is printed, it derives the
level (≥75 light, 65–74 medium-light, 55–64 medium, 45–54 medium-dark, <45 dark; confidence ≤ 0.7). When `isCoffeeBag` is false,
everything is empty with confidence 0 and the first warning says so. `checkThis` lists the fields that **have a value**
and confidence < 0.6 (the UI's "Check this").

**Output:** `profile` (BeanDraft) + `confidence` (same keys), `extras` + `extrasConfidence` (fields not in the
Bean contract yet), `evidence` per field, `checkThis`, `warnings`, and `bean: Partial<BeanFields>` (`source: 'scan'`,
`extractionConfidence` = all confidences, `name`/`isDecaf` only when read).

| Output field | From raw | Feeds prediction today (bean prior, §3.4) | Contract |
|---|---|---|---|
| `roastLevel` | `roastLevel` (+ `roastDegree` fallback) | **Yes**: intercept offset ±1 step, sd 1.5; fresh-bean CO₂ factor | Bean |
| `roastDate` | `roastDate` | **Yes**: days since roast → freshness sd and noise multiplier | Bean |
| `process` | `process` | **Yes**: natural +0.3, honey +0.15 (sd 0.5) | Bean |
| `altitudeM` | `altitude` midpoint, m | **Yes**: −0.2 step / +500 m above 1500 m (sd 0.3) | Bean |
| `isDecaf` | `isDecaf` | **Yes**: mean 0, sd 1 (widens the prior only) | Bean (optional) |
| `roaster`, `name` | same | No; same-coffee / similar-bag key (Phase 4 retrieval) | Bean |
| `origin`, `region`, `variety`, `tastingNotes` | same | No; similarity keys only | Bean |
| `producer` | `producer` | No; similarity key | **new** |
| `altitudeRangeM` | `altitude` | No; keeps the range uncertainty | **new** |
| `species`, `robustaPct` | same | No (prior 0, sd 0.5 planned; Robusta degasses more) | **new** |
| `roastDegree`, `roastDegreeScale` | `roastDegree` | Indirectly via the derived `roastLevel`; a continuous roast term later | **new** |
| `roastLevelBasis` | `roastLevel.basis` | Not yet; planned: trust `stated` more than derived | **new** |
| `bestBeforeDate` | `bestBefore` | No; planned age proxy when no roast date (roast ≈ BB − 6–12 months) | **new** |
| `isBlend` | `isBlend` | No; planned: lower bean variance | **new** |
| `intendedUse` | `brewMethod` | No; planned −0.5 step (sd 1) when roast is unknown and use is filter/omni | **new** |
| `netWeightG` | `netWeightG` | No; planned: shots per bag for aging drift | **new** |

Dropped from the draft: screen size (research §6.4), `components` (blend percentages per origin: rarely printed; revisit later).
Tests: `test/extraction.test.ts` with fixtures in `test/fixtures/extraction.ts` (specialty bag, supermarket blend with only a best-before date,
German label, non-coffee photo, partly unreadable label, altitude range in feet).
