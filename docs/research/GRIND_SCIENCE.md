# Grind science: what sets the right grind, and what Beanz can use

Author: `coffee-research` · Date: 2026-12-01 · Status: first pass, for the `prediction-model` agent and the owner.

> **Method note.** This session could use web *search* but not web *fetch*: every attempt to open a
> full-text page (osti.gov, pmc.ncbi.nlm.nih.gov, pages.uoregon.edu) failed because those hosts aren't allowed
> in the session's network settings. So the claims below come from abstracts, search-indexed excerpts and
> secondary write-ups, not from reading the full papers. Where I give a number, it appears in those
> excerpts. Numbers marked **(my arithmetic)** are my own back-of-envelope calculations from stated inputs.
> Full texts worth reading once access exists are listed in §8.
>
> Source labels: **[PR]** peer-reviewed · **[PP]** preprint · **[P]** practitioner/expert (not peer reviewed) ·
> **[V]** vendor/retailer · **[F]** forum anecdote.
> Evidence labels: **established** (replicated, physically grounded) · **plausible** (some evidence) · **folklore** (often repeated, weak evidence).

---

## Plain-English summary (for the owner)

1. **No formula turns a bag label into a grind number.** Physics explains *why* finer grinding slows a shot, but
   it needs inputs no label gives (particle sizes, how tightly the puck packs, the grinder's real burr gap).
   Learning from your own shots, as Beanz already does, is the right approach, and the research backs it.
2. **The best-supported physics:** finer grounds, and above all more ultra-fine "fines", make the puck harder to push
   water through, so the shot runs slower. This is established in lab studies.
3. **Roast level is the most useful thing on the label.** Light roasts usually need a finer setting than dark
   roasts. Practitioners agree on this, and the mechanism is plausible, but I found no study that measures *how much* finer.
4. **The current "straight line" model is probably wrong at the edges.** Physics and home data both suggest that
   each grind step changes the time by a roughly constant *percentage*, not a constant number of seconds. Near
   your normal shot it hardly matters, but after a very slow or very fast first shot the straight line
   over-corrects. A small change (work in log-time) should fix this.
5. **Bean freshness is less clear than people say.** Some sources say very fresh beans run slow, others say
   fast and erratic, and one controlled test found no difference in total time between 3-day and 3-month-old
   beans. What's consistent is that shots *drift* as a bag ages. Beanz should learn that drift from your shots rather than assume a direction.
6. **Process (natural/washed), altitude, origin and decaf are weak signals.** Practitioner advice exists, but it
   often conflicts, and one lab study found that origin and processing don't change how beans break in the grinder.
   Use them as small, learnable nudges or just as "similar bean" keys.
7. **Things the label can't know:** your grinder's zero point and burr wear, your dose and basket, your puck
   prep, beans ground straight from the freezer (they grind finer), a hot grinder, water. Only your shot log can learn these.
8. **Taste is a useful but noisy signal.** "Sour = grind finer, bitter = grind coarser" is barista rule of thumb.
   Lab tasting studies show sourness and bitterness both rise with stronger coffee, and that people fall into
   different preference groups. So Beanz should learn *your* sweet spot, not assume a universal one.
9. **Best single improvement for a new bag:** recognising the same coffee or roaster you've had before, and reusing that dial-in.

---

## 1. The physics in brief

### 1.1 The causal chain

```
grinder setting ─► burr gap ─► particle size distribution (incl. fines <100 µm)
                                   │
                    dose, tamp ─► bed porosity ε, puck height L
                                   ▼
                         permeability κ (Darcy / Kozeny–Carman)
                                   ▼
             pump pressure ─► flow rate Q ─► shot time to target yield
                                   ▼
            contact time + surface area ─► extraction yield (EY), TDS ─► taste
```

### 1.2 Darcy's law (flow through the puck)

```
Q = (κ · A / μ) · (ΔP / L)
```

| Symbol | Meaning | Units | Typical espresso value |
|---|---|---|---|
| Q | volumetric flow rate | m³/s | ≈1.6 mL/s (36 g in ~22 s after pre-infusion) |
| κ | permeability of the bed (grind + packing) | m² | measured 10⁻¹³–10⁻¹⁴ m² (see below) |
| A | basket cross-section | m² | 58 mm basket: 2.6 × 10⁻³ m² |
| μ | dynamic viscosity of water | Pa·s | ≈3.2 × 10⁻⁴ at 90 °C |
| ΔP | pressure drop across the puck | Pa | ≈9 bar = 9 × 10⁵ Pa |
| L | puck height | m | ≈1 cm (assumption) |

In practice: shot time ∝ 1/Q ∝ 1/κ (dose, basket and pressure fixed). Grinding changes κ, and so do dose and tamp (through L and porosity).

Evidence and limits:
- Corrochano et al. 2015 fitted flow-vs-pressure data from packed beds of roast-and-ground coffee to Darcy's law and got **κ ≈ 10⁻¹³–10⁻¹⁴ m²**. Permeability predicted from dry particle-size data with Kozeny–Carman *disagreed* with the measured values. They fixed this with a porosity-dependent tortuosity correction (power law). **[PR]** ([J. Food Eng. 150:106–116, PDF](https://research.birmingham.ac.uk/files/18167003/Corrochano_et_al_New_methodology_estimate_Journal_Food_Engineering_2015.pdf))
- **Darcy holds only below about 5 bar.** At normal ~9 bar brewing pressure, flow *saturates*: raising the pressure barely raises the flow, because the puck compresses (poroelasticity) and dissolution changes it during the shot. **[PR, also PP]** ([arXiv 2512.21528](https://arxiv.org/html/2512.21528v1); published as Physics of Fluids 38, 063113 (2026), DOI 10.1063/5.0319611)
- Inertial (non-Darcy) effects can be significant at espresso pressure gradients, which may explain why reported permeabilities disagree. **[PP]** ([arXiv 2305.03911](https://arxiv.org/pdf/2305.03911v2))
- **(my arithmetic)** Plugging κ = 10⁻¹⁴ m² into the table above predicts ≈7.5 mL/s, about 5× faster than a real shot.
  Matching ~1.6 mL/s needs an *effective* κ ≈ 2 × 10⁻¹⁵ m². This is consistent with the puck compressing at 9 bar, and it shows why
  Darcy can't be used to predict shot time from first principles. It explains *direction and shape*, not absolute numbers.

### 1.3 Kozeny–Carman (permeability from particles)

```
κ = d² · ε³ / (180 · (1 − ε)²)
```

`d` = effective particle diameter (Sauter mean, m). `ε` = bed porosity (void fraction, unitless). 180 is the
Carman constant for packed spheres. (Textbook form. Corrochano 2015 shows it needs a tortuosity correction for coffee.)

What it means in practice:
- **κ ∝ d².** Halving the effective particle size cuts permeability about 4×. The Sauter mean is dominated by *small*
  particles, so **fines control flow**. Smrke et al. 2024 showed this directly. They added sieved fines (<100 µm) to grounds,
  and a higher share of fines lowered bed permeability, slowed the flow and lengthened the shot. For the same median size, different
  grinders produced different shares of fines. **[PR]** ([Sci. Rep. 2024, s41598-024-55831-x](https://www.nature.com/articles/s41598-024-55831-x.pdf))
  Their slides add that a good sensory result was still possible with relatively high fines ([ZHAW slides](https://zhaw.ch/storage/lsfm/institute-zentren/icbt/analytische-chemie/analytische_technologien/coffee-excellence-center/zhaw-icbt-cec-woc-rolesoffines-smrke.pdf)).
- **Porosity matters a lot.** (my arithmetic) Going from ε = 0.30 to 0.35 raises ε³/(1−ε)² by ×1.84. Dose, tamp and distribution change ε, so they confound grind.
- Espresso grinds are typically **bimodal** (a fines peak plus a main peak) ([Smrke 2024](https://www.nature.com/articles/s41598-024-55831-x.pdf)). A single "d" is a simplification.
- Extraction dissolves solids, so porosity and permeability rise during the shot. Uneven flow paths can then run away from each other: positive feedback, i.e. channeling.
  **[PR]** Lee, Smith & Arshad 2023, Physics of Fluids, DOI 10.1063/5.0138998 ([arXiv 2206.12373](https://arxiv.org/pdf/2206.12373v2)).

### 1.4 Extraction yield, TDS and the brew chart

```
EY (%) = TDS (%) × beverage mass (g) / dose (g)
```
Example **[P]**: 36 g of espresso at 10 % TDS from 18 g → EY = 10 × 36/18 = **20 %** ([Barista Hustle control chart](https://www.baristahustle.com/?p=2173)).

- **TDS** (total dissolved solids, % by mass, measured with a refractometer) = *strength*. **EY** = how much of the dry coffee dissolved.
- **SCA brewing control chart (filter coffee):** "ideal" 1.15–1.35 % TDS at 18–22 % EY (European chart 1.30–1.55 % TDS) **[standard]** ([SCA Uniformity of Extraction procedure](https://sca.coffee:443/s/SCA-Uniformity-of-Extraction-Procedure-2.pdf)). The chart's "bitter/underdeveloped" labels date from 1950s consumer work. UC Davis criticised them for mixing *descriptions* with *preferences* ([SCA News, Towards a New Brewing Chart](https://sca.coffee/sca-news/25/issue-13/towards-a-new-brewing-chart)).
- **Espresso:** EY is commonly given as 18–22 % ([Kaffeemacher, P](https://kaffeemacher.de/en/blogs/kaffeewissen/refractometer-and-tds)), or more broadly 15–25 % ([Wikipedia: Coffee extraction](https://en.wikipedia.org/wiki/Coffee_extraction)). Espresso TDS: worked examples use ~10 %. One forum source says 10–13 % is commonly preferred **[F]** ([home-barista](https://www.home-barista.com/tips/espresso-brewing-control-chart-t10420.html)). I could **not verify** an official espresso TDS band (the often-quoted "8–12 %" is unconfirmed).
- **Fixed ratio ⇒ one degree of freedom.** At a fixed ratio, TDS and EY move together on one line. Beanz fixes dose and ratio, so **grind (→ time) is effectively the only extraction lever it controls**. That makes a time-based model reasonable.
- **Grind vs EY is not monotonic.** Cameron et al. 2020 predicted that EY falls steadily as the grind gets coarser, assuming even flow. Experiments (Mahlkönig EK43) instead showed EY **peaking at an intermediate setting** and falling at very fine settings. Fine settings also gave **poor reproducibility**, which they attributed to uneven flow. **[PR]** ([Matter 2(3):631–648, DOI 10.1016/j.matt.2019.12.019; summary at PNNL](https://www.pnnl.gov/publications/systematically-improving-espresso-insights-mathematical-modeling-and-experiment)). The paper also notes espresso is "typically ground at GS 1.3–2.3" on that grinder, depending on the coffee ([search excerpt of paper](https://www.researchgate.net/publication/338760889_Systematically_Improving_Espresso_Insights_from_Mathematical_Modeling_and_Experiment)).
  Their headline recipe: cut the dose (example 15 g) and grind *much coarser* to reach the same EY more reproducibly. This gives fast shots (<15 s) and lower concentration ([Newcastle blog summary, P](https://blogs.ncl.ac.uk/react/tag/coffee); [Scientific American](https://www.scientificamerican.com/podcast/episode/espresso-may-be-better-ground-coarser/)). Secondary sources disagree on the exact peak setting (1.5 vs 1.7 vs 1.3), so verify in the full text before quoting it.
- **Extraction kinetics:** Moroney et al. 2015 model two stages of extraction from each grain: a **fast** one from broken surface cells and a **slow** one from intact cells inside, on top of a double-porosity bed (pores between grains and within grains). **[PR]** ([Chem. Eng. Sci. 137:216–234, record](https://pure.ul.ie/en/publications/modelling-of-coffee-extraction-during-brewing-using-multiscale-me/)). Schmieder et al. 2023 varied grind, flow rate and temperature in espresso and found **flow rate had the strongest effect** on solids in the cup. The flow-rate effect was stronger at finer grinds and higher temperatures. **[PR]** ([Foods 12(15):2871](https://pubmed.ncbi.nlm.nih.gov/37569140/)).

---

## 2. Bean properties and the right grind

Convention: **"finer"** = a lower setting is needed to hit the same time and yield. **Magnitude**: no source I found quantifies any of
these in seconds or grind steps. The magnitudes in §6 are hand-set priors, not research results.

| Property | Direction | Mechanism | Evidence | Key sources |
|---|---|---|---|---|
| **Roast level** (light → dark) | Light needs **finer**, dark **coarser** | Light roasts are denser and less porous and brittle, so they make fewer fines and flow faster. Dark roasts are more porous and soluble. Mass loss in roasting roughly halves true density (green ≈1.17–1.27 g/cm³ → roasted ≈ half) | **Plausible→established in practice**: strong practitioner agreement and a sound mechanism, but no controlled study of setting vs roast found. Solubility is mixed: espresso TDS rose with roast degree (one Ethiopian coffee, 4 roasts), while in AeroPress, EY *fell* once roast mass loss exceeded ~12–14 % | [Counter Culture, V](https://counterculturecoffee.com/blogs/counter-culture-coffee/coffee-basics-grind-size); density from [US patent 9936717](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9936717); TDS vs roast [PR, PMC7994670](https://pmc.ncbi.nlm.nih.gov/articles/PMC7994670); EY vs roast [PR, Lindsey et al. 2024 Sci. Rep.](https://doaj.org/article/4e0bbfc37b6b41c285199934d52c4eae); roaster data [P, Royal Coffee](https://royalcoffee.com/how-might-roasting-affect-drip-extraction-a-detailed-analysis/) (≈1 % less extraction per 133 s more roast time, informal) |
| **Bean density / altitude** | Denser / higher-grown → **finer** | Harder beans fracture into fewer fines | **Plausible (weak).** Altitude correlates with green density, but other factors matter (latitude, soil, cultivar). No grind-setting data found. Roasting changes density far more than origin does | [Roast Magazine](https://www.roastmagazine.com/stories/beyond-elevation); [Royal Coffee density, P](https://royalcoffee.com/green-coffee-analytics-part-iv-density/) |
| **Processing** (washed / natural / honey / anaerobic) | Practitioner consensus: natural **coarser** than washed, honey in between. Anaerobic unknown | Claimed: naturals are more degraded/soluble and extract faster | **Folklore→plausible.** Consistent retailer advice, but no measurements. Lab result: **particle size distribution is independent of origin and processing** (Uman et al. 2016, EK43, laser diffraction), so any effect has to come from solubility or flow chemistry, not fines | [Clive, V](https://clivecoffee.com/blogs/learn/your-coffee-bag-can-help-you-be-a-better-barista); [Uman 2016 PR](https://link.springer.com/article/10.1038/srep24483) |
| **Species** (arabica vs robusta) | Unknown | Robusta is often said to be harder and gives more crema. True density 0.95–1.16 g/cm³ vs arabica 0.91–1.09 in one study (roast not separated) | **Unknown.** Crema claim well repeated (qualitative) | [FAO/AGRIS record, Gayo coffee](https://agris.fao.org/search/en/records/67dac2ad677d8be0233bb422); [Seattle Coffee Gear, V](https://www.seattlecoffeegear.com/blogs/learning-center/arabica-vs-robusta) |
| **Variety** (e.g. Ethiopian heirloom) | Unknown | Heirloom lots mix bean sizes | **Folklore.** No data | [Sample Coffee, V](https://samplecoffee.com.au/coffee/beriti) |
| **Days since roast / CO₂** | **Conflicting** for very fresh beans: some say slow (CO₂ resists flow → coarser), others say *fast and erratic*. Ageing beans → shots speed up → **finer** over a bag's life | CO₂ outgassing (fastest in the first 24–72 h, then slows over weeks); staling changes brittleness and fines | **Plausible** for drift within a bag (very widely reported); **weak/conflicting** for the fresh-bean direction. Barista Hustle's controlled test (3 days vs 3 months off roast) found **no significant difference in total shot time** **[P]** | [Barista Hustle, P](https://www.baristahustle.com/?p=215108); [Clive "too fresh", V](https://clivecoffee.com/blogs/learn/is-your-coffee-too-fresh); [home-barista ageing thread, F](https://www.home-barista.com/tips/grinding-finer-as-coffee-ages-t97839.html); [Papel Espresso, V](https://www.papelespresso.com/?p=36835) |
| **Bean temperature / freezing** | Cold or frozen beans grind **finer and more uniform** → slower shot at the same setting → set **coarser** | Brittle fracture when cold | **Established** for particle size (Uman 2016: colder → narrower distribution, smaller mean; biggest change between room temperature and −19 °C). **Plausible** for shot time (blog tests: frozen-ground doses ran slower) | [Uman 2016 PR](https://link.springer.com/article/10.1038/srep24483); [Clive Weber Bean Cellar test, V](https://clivecoffee.com/blogs/learn/weber-workshops-bean-cellar-experimenting-with-freezing-coffee); Pignatone et al. 2026 Appl. Sci. 16:4886 on bean thermal treatments (results not read) [PR](https://www.mdpi.com/2076-3417/16/10/4886) |
| **Bean moisture / storage** | Unknown | (none measured) | **Folklore.** No data found | – |
| **Decaf** | **Conflicting**: some say coarser (more fines), some say finer | Decaffeination alters cell structure and solubility. Decafs are often roasted darker | **Folklore.** Contradictory retailer advice | [Complete Home Barista, V](https://completehomebarista.com/faqs/decaf-health/does-decaf-adjust-grind-or-time/); [home-barista, F](https://www.home-barista.com/tips/dialing-in-decaf-coffee-t79972.html) |
| **Blend vs single origin** | No direction | A blend's particle size distribution is a mix of its components' distributions (per Gagné, relayed by Rao) | **Plausible** (variance, not direction) | [Scott Rao, P](https://www.scottrao.com/blog/2021/3/8/solubility-matching-and-blending-coffee) |
| **Bean size / screen size** | Unknown | – | **No evidence found** | – |

---

## 3. Non-bean factors that confound grind (what the label can't explain)

| Factor | Effect | Evidence |
|---|---|---|
| **Grinder burr geometry** | Different grinders give different fines shares at the same median size. Conical burrs tend to be bimodal | **Established** ([Smrke 2024 PR](https://www.nature.com/articles/s41598-024-55831-x.pdf)) |
| **Zero point and dial calibration** | The dial's "0" rarely equals true burr contact. A misaligned zero grinds coarser than the number says. Every machine has an offset | **Established in practice** ([Clive/Eureka zero point, V](https://support.clivecoffee.com/en/eureka-mignon-series-how-to-dial-in-from-the-zero-point); [La Marzocco Home, V](https://home.lamarzoccousa.com/?p=327933)) |
| **Microns per step** | Vendor and user figures: Acaia Orbit 7.5 µm per tick, Timemore 8.8 µm per click, Baratza Vario ~9 µm per micro-step (user guess). Not comparable across grinders | **Vendor/forum** ([Acaia, V](https://help.acaia.co/hc/en-us/articles/8970645292820-Orbit-Grinder-Glossary); [home-barista Vario, F](https://www.home-barista.com/grinders/baratza-vario-grind-size-by-steps-t68245.html)) |
| **Non-linearity near zero** | Each step toward burr contact adds proportionally more fines | **Plausible** ([Medium calibration write-up, P/F](https://medium.com/@markalshemmeri/calibrating-a-coffee-grinder-ed55315c1390)); Malvern laser-diffraction note: a large share of fines at the smallest gap ([V](https://www.malvernpanalytical.com/en/learn/knowledge-center/application-notes/AN121220DistributionOfCoffee)) |
| **Burr wear and grinder heat** | Grind drifts. A warm grinder reportedly grinds coarser and speeds shots up | **Plausible** ([BeanScene, P](https://www.beanscenemag.com.au/why-grinds-become-coarser-when-the-grinder-heats-up-and-its-impact-on-extraction-speed)) |
| **Dose and basket** | Dose changes puck height and porosity. A home log showed the same 16→19 g dose change cost 5 s at one setting and 13 s one step finer | **Established direction**; the magnitude is one user's anecdote ([home-barista, F](https://www.home-barista.com/tips/effect-dose-and-grind-graphical-representation-t22537.html)) |
| **Puck prep and channeling** | Uneven flow runs away (positive feedback), giving fast shots with low EY. Worse at fine settings | **Established** ([Lee 2023 PR](https://arxiv.org/pdf/2206.12373v2); [Cameron 2020 PR](https://www.pnnl.gov/publications/systematically-improving-espresso-insights-mathematical-modeling-and-experiment)) |
| **Water temperature** | Higher temperature raises extraction. Its effect on flow interacts with grind. In drip, temperature at fixed TDS/EY barely changed the sensory profile | **Established** ([Schmieder 2023 PR](https://pubmed.ncbi.nlm.nih.gov/37569140/); [Batali 2020 PR](https://www.nature.com/articles/s41598-020-73341-4)) |
| **Pressure and pre-infusion** | Flow is nearly pressure-independent around 9 bar. Pre-infusion flow rate barely moved EY (19.5–20.0 %) in one vendor test, but adds time before first drops | **[PR]** [arXiv 2512.21528](https://arxiv.org/html/2512.21528v1); **[V]** [Decent](https://decentespresso.com/docs/the_impact_of_the_preinfusion_flow_rate_on_espresso_extraction) |
| **Water chemistry, retention** | Affect taste and extraction, and retention adds stale grounds. No grind-time numbers found | Not quantified here |

---

## 4. Existing formulas, models and tools

- **Darcy + Kozeny–Carman** (§1.2–1.3): good for direction and shape, unusable for absolute prediction without measured permeability.
- **Cameron et al. 2020**: continuum extraction + Darcy flow model, experimentally calibrated on the EK43. Practical result: reproducibility is better at coarser grind with a lower dose. EY peaks at an intermediate grind. No grind-setting *predictor* for arbitrary beans.
- **Moroney et al. 2015/2016**: multiscale fast/slow extraction kinetics, for filter/immersion. **Lee et al. 2023**: channeling as a two-pathway instability. **Poroelastic model (2025/26)**: flow saturating with pressure.
- **Published bean→grind predictors or apps:** **none found.** Searches turned up no peer-reviewed or vendor model that predicts a grind setting from bean attributes. Grinder makers publish rough method charts (e.g. a [DF64 grind chart, V](https://cdn.shopify.com/s/files/1/0774/3632/2009/files/1_DF64_Grind_Size_US.pdf)), not bean-specific settings. The README's statement that "there is no validated equation" stands.
- **Setting → time shape.** No controlled published dataset found. Forum opinion: it isn't linear ([home-barista, F](https://www.home-barista.com/tips/espresso-extraction-time-t92653.html)). A physics-derived form is in §6.2.
- **Dial-in heuristics [P]:** fix dose and ratio, change one variable, use time as the output, then taste for the final tweak ([Barista Hustle](https://www.baristahustle.com/?p=2086); [SCA "Coffee Decoded: dialling in"](https://sca.coffee/sca-news/coffee-decoded-14-dialling-in)).

---

## 5. Taste diagnostics

- **"Sour = under-extracted, bitter = over-extracted"** is universal barista guidance **[P]**. For espresso, peer-reviewed sensory evidence is thin. I found none specific to espresso.
- **Drip coffee sensory studies [PR]:** Frost, Ristenpart & Guinard 2020 (J. Food Sci. 85(8)) found that, across three roasts, coffee was **more bitter *and* more sour at higher TDS** and sweeter at lower TDS. Bitterness peaked at high TDS *and* high EY ([SCA summary](https://sca.coffee/sca-news/25/issue-13/towards-a-new-brewing-chart); [summary in PMC7536440](https://pmc.ncbi.nlm.nih.gov/articles/PMC7536440)).
  So sourness is not a clean "low extraction" marker. Strength drives it too.
- **People differ:** the 2023 Sensory and Consumer Brewing Control Chart found **two consumer preference clusters** with different likes and dislikes across TDS and EY **[PR]** (Guinard et al., J. Food Sci. 88(5):2168–2177, DOI 10.1111/1750-3841.16531; [UC Davis news](https://coffeecenter.ucdavis.edu/news/uc-davis-coffee-center-contributes-research-new-brewing-control-chart)).
- **Reliability:** evidence strength is **plausible** for the direction of taste tags (sour → more extraction) at a fixed ratio, and **weak** for their magnitude. Channeled shots can taste sour *and* bitter (uneven extraction). Home users often confuse sour and bitter (common practitioner observation; I found no measurement).

---

## 6. Implications for the Beanz model

### 6.1 Ranked label-derivable features

Magnitudes are **hand-set priors** (no published effect sizes exist). Units: Barista-Express steps (15-step scale) and fraction of
scale `u`, assuming `k ≈ 3 s/step` near 27 s. "Finer" = negative.

| Rank | Feature | Prior direction | Suggested prior mean (sd) | Evidence | Notes vs current MODEL.md §3.2 |
|---|---|---|---|---|---|
| 1 | **Same coffee / same roaster** (`roaster`, `name`) | reuse that past dial-in point | treat as near-observation: shrink to past `u*` with sd ≈ 0.5 step | strongest practical signal (roasters are consistent; not studied) | Keep. Make it a first-class retrieval step before the regression |
| 2 | **`roastLevel`** (5 levels) | light finer | ±1 step at the extremes (≈ ±0.067 u ≈ ±3 s), sd 1 step | plausible / strong practitioner agreement | Keep the legacy values, but give them a *prior sd* ≈ their own size. Magnitude is unverified |
| 3 | **`intendedUse`** filter / omni | finer (proxy for light roast) | −0.5 step if roast not stated, sd 1 | plausible | Keep, only as a roast proxy (don't double-count when roast is stated) |
| 4 | **Bag age** (`roastDate` → days at the shot) | within-bag drift: faster over time → finer | drift −0.2 s/shot (keep), **learned per user**; for <7 days: **mean 0, sd 1.5 steps, noise ×1.5** | drift plausible; fresh-bean direction conflicting | **Change** "<7 days +0.5" to a 0 mean with wide variance. Keep ">30 days −0.5" but with sd ≥ 0.5 |
| 5 | **`process`** | natural/honey: *coarser* per practitioner consensus | natural +0.3, honey +0.15, anaerobic 0 (sd 0.5) | folklore→plausible; Uman 2016 found no particle-size effect | **Sign conflict:** MODEL.md has natural −0.3 (finer). Sources say coarser. Use a small prior and let ridge decide |
| 6 | **`isDecaf`** | unknown | 0 (sd 1 step) | sources contradict | **Change** −0.5 → 0, variance only |
| 7 | **Robusta content** (*new*, `robustaPct`) | unknown | 0 (sd 0.5) | unknown | Add the field (Italian blends often contain ~10–20 % robusta). Similarity key |
| 8 | **`altitudeM`** | higher finer | −0.2 per +500 m above 1500 m (sd 0.3) | weak | Slightly weaker than current. Often missing |
| 9 | **`tastingNotes`** | roast proxy only | – | weak | Keep only as a fallback for roast |
| 10 | `origin`, `region`, `variety`, `isBlend` | none | similarity keys; blend → lower bag variance | weak | Keep as k-NN keys, not β |

### 6.2 Functional form: setting → time (the linear model is only locally justified)

Derivation (plausible, not validated): Kozeny–Carman gives κ ∝ d². If the effective particle size grows roughly linearly with burr gap,
and the gap is linear in the dial, `d ∝ (s − s₀)`. Then after the pre-infusion delay

```
t − t_delay ∝ 1/κ ∝ (s − s₀)^(−2)     ⇒     d ln(t − t_delay)/ds = −2/(s − s₀)
```

Over the espresso range that is close to **log-linear**:

```
ln(t36 − δ) = α − β · u        (δ ≈ the legacy delay, ≈ 6 s; β = per-machine, in "log-seconds per full scale")
seconds per step = β_step · (t − δ)
```

Consequences **(my arithmetic)**, calibrated to the README's ~3 s/step at 27 s (β_step ≈ 0.14):
- At 40 s: ≈ 4.9 s/step. At 18 s: ≈ 1.7 s/step. This neatly spans the "2–4 s/step" owners report and suggests that spread is partly *where on the curve* they measured.
- **First-shot correction from a choked 60 s shot:** linear says (60 − 27)/3 = **11 steps coarser**. Log-linear says ln(54/21)/0.14 ≈ **6.6 steps**. The linear model overshoots badly far from target, which matters most for the first shot (the biggest error source in MODEL.md's eval).
- Near the window (25–30 s) the two forms differ by <0.5 s, so this changes little once the bag is dialled in.
- Noise is probably **multiplicative** too (a fixed % of time), so fit on the log scale with σ in log units.

Recommendation: **implement `ln(t36 − δ)` linear in `u`** (still a conjugate normal model, so the existing Bayesian machinery carries over).
Keep the linear model as a baseline in the eval and ship the log form only if the eval (with the nonlinear simulator below) beats it.
Caveats: fines don't scale linearly with gap (more fines near zero → steeper at the fine end), flow saturates near 9 bar, and grinders differ. The exponent is therefore something to **learn per machine**; don't fix it.

### 6.3 Simulator (`packages/model/src/eval/`): changes vs current assumptions

| Current assumption (MODEL.md §2) | Proposed change | Why |
|---|---|---|
| `t = a − k·setting` (linear truth) | Truth `t = δ + C·(s − s₀ + ε_machine)^(−p)`, with p ~ U(1.5, 2.5) and s₀ a per-machine zero offset; keep linear as a scenario | The model is currently tested on its own assumption (optimistic). Physics implies a convex curve |
| Noise σ = 1 s additive | Multiplicative CV ≈ 3–5 % (assumption) plus additive 0.5 s | Variance grows with time; EY variance grows at extremes (a [blog replot of home data, P](https://rmckeon.medium.com/espresso-volcano-5f3e9b857322) saw more EY variance at coarse settings) |
| Channeling 5 %, independent of setting | Probability rising as the grind gets finer (e.g. 3 % at target → 15 % at −3 steps) | Cameron 2020: fine settings are irreproducible |
| Ideal setting = roast mean ± N(0, 1) | Add true feature effects drawn around the priors **with sign uncertainty** (process, decaf), plus features with true effect 0 | Tests that the ridge prior doesn't lock in folklore |
| Aging −0.2 s/shot linear | Days-based drift (faster early, then slowing), a per-user drift rate, and a scenario where fresh beans run *fast/erratic* | Conflicting evidence; the model must learn the sign |
| Taste follows time only | Taste from simulated EY/TDS with per-user sweet spot (2 preference clusters) and ~20 % tag confusion (assumption) | Guinard 2023 clusters; Frost 2020 shows sour/bitter aren't one axis |
| Yield normalisation exact | Add a normalisation error (the shot doesn't flow linearly in time) | Currently optimistic |
| – | Scenarios: frozen beans (all settings ~0.5–1 step "finer-acting", magnitude unknown), burr wear (k drifts across bags), dose changes | Confounders from §3 |
| Compliant user | Some users skip steps or change dose | Realism |

### 6.4 Draft extraction fields (MODEL.md §4)

- **Keep:** `roaster`, `name`, `roastLevel`, `roastLevelEvidence`, `roastDate`, `bestBeforeDate`, `intendedUse`, `process`, `isDecaf`, `isBlend`, `components`, `tastingNotes`, `netWeightG`, `origin`/`region`/`variety` (similarity only), `altitudeM` + `altitudeRangeM` (low weight).
- **Add:** `species` / `robustaPct` (often printed on Italian-style blends); `roastDegreeNumeric` (some roasters print an Agtron/colour value: a more precise roast measure when present); `decafMethod` (optional, low priority).
- **Drop / don't add:** bean screen size (rarely printed, no evidence).
- **Not on the label but worth asking once (user/machine settings):** beans stored frozen and ground cold (yes/no), basket size, typical dose. These shift the whole curve and are known confounders.

### 6.5 What only the feedback loop can learn

Machine zero offset and burr wear; the real step→time curve shape (exponent) per grinder; dose/basket/puck-prep habits and their noise;
the user's preferred time and taste-tag reliability; the sign and size of freshness drift for this user's storage; the true size of the
roast/process effects for *their* roasters; the effect of freezing or of a warm grinder. **Don't rely on** process, decaf, altitude or variety
for more than ~0.5 step without user data, and don't treat taste tags as exact time offsets.

---

## 7. Open questions

1. Is grind → time convex (log-linear/power) on real home grinders? **Test:** fit linear vs log on the owner's existing Barista Express history (legacy `beanz.v1` export). This is the cheapest high-value check.
2. How big is the roast-level effect in steps? No published number. Learn it from user bags; the eval should show how fast the ridge recovers it.
3. Fresh-bean direction (slow vs fast/erratic). Conflicting sources.
4. Process and decaf directions. Practitioner sources contradict each other and MODEL.md.
5. Exact Cameron 2020 numbers (peak setting, dose recipe) and the fines percentages in Smrke 2024: these need the full texts (blocked this session).

## 8. Full texts to read when network access allows

Cameron et al. 2020 *Matter* ([uoregon PDF](https://pages.uoregon.edu/chendon/publications/2020/74.%20Matter,%20Espresso%20extraction.pdf), [OSTI](https://www.osti.gov/pages/servlets/purl/1973594)) ·
Smrke et al. 2024 ([PMC10920694](https://pmc.ncbi.nlm.nih.gov/articles/PMC10920694)) · Uman et al. 2016 ([PMC4834475](https://pmc.ncbi.nlm.nih.gov/articles/PMC4834475)) ·
Schmieder et al. 2023 ([PMC10418593](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10418593/)) · Guinard et al. 2023 (DOI 10.1111/1750-3841.16531) ·
Pignatone et al. 2026 ([MDPI](https://www.mdpi.com/2076-3417/16/10/4886)) · poroelastic espresso ([arXiv 2512.21528](https://arxiv.org/abs/2512.21528)).
