# Grind science: what sets the right grind, and what Beanz can use

Author: `coffee-research` · Date: 2026-12-01 · Status: **second pass** (full texts checked where reachable), for the `prediction-model` agent and the owner.

## Changelog: second pass vs first pass

**Full texts read this pass:** Cameron et al. 2020 *Matter* (PDF from pages.uoregon.edu), Smrke, Eiermann & Yeretzian 2024 *Sci. Rep.* (PDF mirrored on pages.uoregon.edu),
Uman et al. 2016 *Sci. Rep.* (PDF on pages.uoregon.edu), Guinard et al. 2023 *J. Food Sci.* (PDF on pages.uoregon.edu), and a new source,
Smrke et al. 2018 *J. Agric. Food Chem.* on CO₂ degassing (PDF on pages.uoregon.edu).
**Still not read:** pmc.ncbi.nlm.nih.gov answers but serves a reCAPTCHA page, so it gives no text. arXiv, MDPI, nature.com, Springer and the
Birmingham repository are refused by the network proxy. So Schmieder 2023, Lee 2023, the poroelastic paper (arXiv 2512.21528), Pignatone 2026 and
Corrochano 2015 remain **abstract-only**. Barista Express facts come from search excerpts only (breville.com, home-barista.com and similar hosts are blocked).

What changed:

1. **Grind → time shape (flips the strength of a recommendation).** Cameron 2020's measured shot time is **linear in grind setting** over 24–38 s
   (R² = 0.995, stated in the paper). Smrke 2024's times over a wider 9–66 s range are **strongly convex**: log-time fits much better than linear.
   Taken together: the curve is close to linear inside the normal window and convex across a wide range. The first pass said "implement log-time".
   It now says **test both and let the owner's data decide; cap the size of big first-shot corrections either way** (§6.2).
2. **Smrke 2024 corrected.** The study used **one grinder** (Bentwood Vertical 63), not several. The "different grinders give different fines shares"
   line is background from their earlier capsule study, not a result here. The first-pass line "conical burrs tend to be bimodal" had no source and is removed.
   New verified numbers: fines share 15–26 % across 250→160 µm burr gaps, and fines act **only through permeability**.
3. **Uman 2016 narrowed.** "Particle sizes don't depend on origin or processing" rests on 4 light-to-medium coffees (Agtron 59–68), only **one** of them a natural,
   ground on Turkish burrs. It says **nothing about roast degree**. The cold-bean result is verified (mode −31 % from 20 °C to −196 °C).
4. **Roast degree now has numbers.** Darker roasts hold **~3.7× more CO₂** than light (Smrke 2018, verified). Practitioner measurements (not peer reviewed) say darker roasts shatter into **more fines**
   at the same setting. That supports the existing direction (light → finer, dark → coarser). The magnitude is still unknown.
5. **Fresh beans.** There is still no controlled study of CO₂ vs espresso flow. New: CO₂ release time-scales of ~1–2 weeks (at 35 °C), dark ≫ light, and up to 75 % of the gas is lost on grinding.
   The model should treat freshness as **roast-dependent** (interaction), with the sign still learned.
6. **Cameron 2020 numbers pinned down.** The extraction-yield peak is at EK43 setting **1.7** (it was "1.3–1.7?"). Tamping force made **no appreciable difference**. At 9 bar, fine settings **clogged**,
   so the experiments used 6 bar. Shot-time scatter is larger at fine settings.
7. **Guinard 2023 verified.** It is about drip coffee. The two preference groups are 57 % and 43 % of consumers. The study was funded by the SCA with underwriting from Breville.
8. **Darcy arithmetic redone for the Barista Express 54 mm basket** (was 58 mm). The conclusion is unchanged.

→ The prediction-model agent should act on **§6.0 "Changes to §6 since first pass"**.

> **Labels.** Source: **[PR]** peer-reviewed · **[PP]** preprint · **[P]** practitioner/expert (not peer reviewed) · **[V]** vendor/retailer · **[F]** forum anecdote.
> Evidence: **established** (replicated, physically grounded) · **plausible** (some evidence) · **folklore** (often repeated, weak evidence).
> Verification: **✔ full text**: verified from the full text this pass · **(abstract)**: from abstract or search excerpts only · **(fig-read)**: number I read off a published figure (approximate, ±1 s or ±0.5 %) · **(my arithmetic)**: my own calculation.

---

## Plain-English summary (for the owner)

1. **No formula turns a bag label into a grind number.** The physics explains *why* finer grinding slows a shot, but it needs inputs no label gives.
   Learning from your own shots, as Beanz does, is the right approach.
2. **What's best supported:** the ultra-fine dust ("fines", under 0.1 mm) controls how fast water gets through the puck. More fines means a slower shot.
   A 2024 lab study showed this directly, and it also found the fines didn't hurt the taste (✔ full text).
3. **How time responds to the dial depends on how far you are from target.** Near your usual 25–30 s, each click changes the time by about the same
   number of seconds (a café study found a straight line). Far from target (a 10 s gusher or a 60 s choke) the curve bends, and each click changes the time by a
   roughly constant *percentage*. So after a wildly off first shot, Beanz should move several clicks, but not as many as a straight line would suggest.
4. **Roast level is still the most useful label field.** Darker beans are more porous, carry more CO₂ and (per roasters' measurements) shatter into more fines, so they need a
   *coarser* setting than light roasts. Nobody has published how many clicks that is.
5. **Fresh beans:** darker roasts release ~3–4× more gas than light ones, mostly over the first one to two weeks. Whether very fresh beans run slow or fast on espresso is still not settled.
   Beanz should learn it, and expect bigger freshness effects on darker roasts.
6. **Cold beans grind finer** (lab-verified). Beans ground straight from the freezer will run slower at the same click. A hot grinder (several shots back-to-back) probably grinds a bit coarser.
7. **Your Barista Express:** there's no published measurement of how many microns each click moves the burrs. Owners commonly report about 3 s per click near target.
   The inner burr shifts the whole scale, so after changing it Beanz should treat the grinder as recalibrated.
8. **Taste:** in a large tasting study of drip coffee, people split into two camps (57 % and 43 %) who liked different strengths and extractions. Beanz should learn *your* sweet spot.

---

## 1. The physics in brief

### 1.1 The causal chain

```
grinder setting ─► burr gap ─► particle size distribution (fines <100 µm + "boulders")
                                   │
                    dose, (tamp)─► bed porosity ε, puck height L
                                   ▼
                         permeability κ (Darcy / Kozeny–Carman)
                                   ▼
             pump pressure ─► flow rate Q ─► shot time to target yield
                                   ▼
            contact time + surface area ─► extraction yield (EY), TDS ─► taste
```

Tamp is in brackets: Cameron 2020 "explored a range of tamp pressures but did not observe an appreciable variation in shot time or EY" **[PR] ✔ full text** ([PDF](https://pages.uoregon.edu/chendon/publications/2020/74.%20Matter,%20Espresso%20extraction.pdf), p. 641).

### 1.2 Darcy's law (flow through the puck)

```
Q = (κ · A / μ) · (ΔP / L)
```

| Symbol | Meaning | Units | Typical espresso value |
|---|---|---|---|
| Q | volumetric flow rate | m³/s | ≈1.6 mL/s (36 g in ~22 s after pre-infusion) |
| κ | permeability of the bed (grind + packing) | m² | reported 10⁻¹³–10⁻¹⁴ m² (Corrochano 2015, abstract) |
| A | basket cross-section | m² | **54 mm Barista Express basket: 2.29 × 10⁻³ m²** |
| μ | dynamic viscosity of water | Pa·s | ≈3.2 × 10⁻⁴ at 90 °C |
| ΔP | pressure drop across the puck | Pa | ≈9 bar = 9 × 10⁵ Pa |
| L | puck height | m | ≈1 cm (assumption) |

At fixed dose, basket and pressure: shot time ∝ 1/Q ∝ 1/κ.

- Corrochano et al. 2015: Darcy fits flow vs pressure for coffee beds, κ ≈ 10⁻¹³–10⁻¹⁴ m². Kozeny–Carman from dry particle sizes disagreed and needed a tortuosity correction. **[PR] (abstract)**. The full text is on a blocked host ([J. Food Eng. 150:106–116](https://research.birmingham.ac.uk/files/18167003/Corrochano_et_al_New_methodology_estimate_Journal_Food_Engineering_2015.pdf)).
- Darcy-like flow holds only below ~5 bar. Near 9 bar, flow *saturates* (poroelastic puck) **[PR] (abstract)** ([arXiv 2512.21528](https://arxiv.org/html/2512.21528v1); Physics of Fluids 38, 063113 (2026), DOI 10.1063/5.0319611).
  Consistent with this, Cameron 2020 found that at 9 bar "clogging at fine grind settings" occurred, so they ran their experiments at 6 bar **✔ full text** (p. 641).
- **(my arithmetic)** κ = 10⁻¹⁴ m² in the table predicts ≈6.4 mL/s, ~4× a real shot. Matching 1.6 mL/s needs an *effective* κ ≈ 2.5 × 10⁻¹⁵ m².
  Darcy gives direction and shape, not absolute shot times.
- New, not read: a 2026 *Royal Society Open Science* paper relating permeability to connected pore fraction via X-ray micro-CT ([Lancaster eprint](https://eprints.lancs.ac.uk/id/eprint/236512)) **[PR] (abstract)**.

### 1.3 Kozeny–Carman and fines

```
κ = d² · ε³ / (180 · (1 − ε)²)
```

`d` is the effective (Sauter-mean) diameter and `ε` the porosity. κ ∝ d², and the Sauter mean is dominated by small particles, so **fines control flow**.

**Smrke, Eiermann & Yeretzian 2024 [PR] ✔ full text** ([Sci. Rep. 14:5612](https://www.nature.com/articles/s41598-024-55831-x.pdf); read from [mirror PDF](https://pages.uoregon.edu/chendon/coffee_literature/coffee_lit_rev/2024_ep1_fines_nicole_battefeld-montgomery.pdf)):
- Setup: **one grinder**, a Bentwood Vertical 63, whose scale reads burr spacing in µm (settings 160, 170, 180, 190, 210, 250). One coffee (Costa Rica, pulped natural, 143 Colorette Pt).
  Doses were 20 g → 40 g at 9 bar on a Victoria Arduino Black Eagle with a VST 20 g basket and 20 kgf tamp, in 3 replicates. Particle sizes were measured by imaging (Camsizer X2), not laser diffraction.
- Sieved fines (<120 µm sieve) were added at 1, 2 or 4 g to coarser grinds. **More fines → lower permeability → lower flow → longer time.**
  Flow-profile shapes did not change, so the authors conclude fines "are from a practical standpoint only modifying coffee bed permeability".
- Fines share (volume <100 µm) without added fines fell from ≈25.6 % (X50 ≈ 232 µm) to ≈15.0 % (X50 ≈ 352 µm) across the setting range. The relationship is a 2nd-order polynomial in burr spacing **(fig-read, Fig. 2)**.
- A PLSR on the whole size distribution: particles <150 µm lengthen the shot, 150–250 µm are neutral, and >250 µm shorten it. Shot time was predicted well from **fines share + X50** (both significant, similar weight).
- Shots of <10–15 s still reached 17–18 % EY (>80 % of the maximum). Maximum EY came at shots >40 s. The taster's best cup was at ~30 s and 19–20 % EY, and **no sensory penalty from added fines** was found (single Q-grader, not blind).
- Correction: the line "for a given median grind size, different grinding technologies can yield a different share of fines" is the paper's *background*, citing the authors' 2020 capsule study. It was not shown here.

Cameron 2020 **✔ full text**: at EK43 setting 2.5, **99 % of particles (by count) are <100 µm and they make up 80 % of the surface area**. Grinding finer *raises the share* of fines, but **the fines' size stays the same**. Boulder size follows burr gap (Fig. 2).
Uman 2016 **✔ full text**: 99 % of particles by count are below ~70 µm (EK43, Turkish burrs, setting 2.7).

Other points:
- Porosity matters: going from ε = 0.30 to 0.35 raises ε³/(1−ε)² by ×1.84 (my arithmetic). Dose and distribution confound grind.
- Dissolution raises permeability during the shot, and uneven paths can run away (channeling) **[PR] (abstract)** Lee, Smith & Arshad 2023, Phys. Fluids, DOI 10.1063/5.0138998 ([arXiv 2206.12373](https://arxiv.org/pdf/2206.12373v2)).

### 1.4 Extraction yield, TDS and the brew chart

```
EY (%) = TDS (%) × beverage mass (g) / dose (g)
```

- Cameron 2020 restates the SCA guidance: coffee "most frequently tastes best" at **17–23 % EY**, with >23 % typically bitter and <17 % often sour **✔ full text** (p. 632).
  Filter-coffee chart: 1.15–1.35 % TDS at 18–22 % EY ([SCA](https://sca.coffee:443/s/SCA-Uniformity-of-Extraction-Procedure-2.pdf)). I could **not verify** an official espresso TDS band.
- Fixed dose and ratio leave one degree of freedom, so **grind (→ time) is Beanz's only extraction lever**. A time-based model is reasonable.
- **Grind vs EY is not monotonic — Cameron 2020 [PR] ✔ full text.** With 20 g → 40 g at 6 bar and 92 °C (EK43, San Remo Opera, Puqpress at 98 N, 5 replicates per point):
  - The model, assuming uniform flow, predicts EY rising steadily as the grind gets finer. Measured EY instead **peaks at setting 1.7 (≈23 %)** and falls at finer settings (≈21.3 % at 1.1) **(fig-read, Fig. 4B)**.
  - The estimated EY deficit from partial clogging is **2.6 %, 6.1 % and 13.1 %** at settings 1.5, 1.3 and 1.1 (p. 643).
  - The same 22 % EY was reached at settings 1.3 and 2.0, but these cannot be chemically identical cups. Espresso is "typically ground at GS 1.3–2.3" on the EK43, depending on the coffee.
  - Their recipe: down-dose to 15 g and grind much coarser, giving the same EY with high reproducibility in "very fast shots (<15 s)". A café using it cut coffee per drink by 25 % and shot times to ~14 s.
- **Extraction kinetics:** Moroney et al. 2015 describe fast and slow extraction stages **[PR] (abstract)** ([record](https://pure.ul.ie/en/publications/modelling-of-coffee-extraction-during-brewing-using-multiscale-me/)).
  Schmieder et al. 2023 found flow rate had the strongest effect on solids, and more so at finer grinds and higher temperatures **[PR] (abstract)** ([Foods 12(15):2871](https://pubmed.ncbi.nlm.nih.gov/37569140/)).

---

## 2. Bean properties and the right grind

Convention: **"finer"** = a lower setting is needed for the same time and yield. Magnitudes in steps are **not published** for any property. §6 priors are hand-set.

| Property | Direction | Mechanism and numbers | Evidence | Key sources |
|---|---|---|---|---|
| **Roast level** (light → dark) | Light **finer**, dark **coarser** | Darker beans are more porous and brittle. They shatter into **more fines at the same setting**, so they run slower and need to be ground coarser. Roasting expands volume by up to 80 %, dark roasts lose ~20 % of dry matter, density falls from ~1.3 (green) to ~0.7 (dark) and porosity rises to ~0.5 (figures cited in Smrke 2018's introduction ✔ full text; the paper prints the densities as "kg/m³", which must mean g/cm³). Roasters' measurements: dark roast gave more fines at every setting tested (Royal Coffee). Median 305 µm just past first crack vs 120 µm past second crack at a constant setting (BeanScene). Both are search excerpts, not read in full | **Plausible → established in direction** (mechanism, consistent practitioner measurements). **Magnitude unknown**; no peer-reviewed setting-vs-roast study found | [Smrke 2018 PR](https://pages.uoregon.edu/chendon/coffee_literature/old_literature/2018%20J.%20Agric.%20Food%20Chem.,%20Offgassing%20roasted%20coffee.pdf); [Royal Coffee P](https://royalcoffee.com/grinder-alignment-an-evaluation-of-consistency-cupping-settings-and-the-impact-of-roast-degree/); [BeanScene P](https://www.beanscenemag.com.au/inside-a-coffee-roast/); [Perfect Daily Grind P](https://perfectdailygrind.com/2021/05/why-are-some-coffee-beans-harder-to-grind-than-others/); TDS vs roast [PMC7994670 PR](https://pmc.ncbi.nlm.nih.gov/articles/PMC7994670) (abstract) |
| **Roast level → CO₂** | Darker = **more gas** | Whole beans, 400 h at 35 °C: light **2.5–2.8**, medium **4.7–6.6**, dark **8.5–11.9 mg/g**. Roast degree matters more than roast speed. Weibull time-scales were 153–377 h, from a fast mechanism (~20 % of the gas, λ ≈ 38 h) plus a slow one (λ ≈ 183 h). Light roasts were still degassing after 800 h (1 month). **Up to 75 %** of trapped gas left during or within 90 s of grinding (fresh coffee). Ground Robusta released up to 3.9 mg/g vs Arabica up to 3.0 | **Established (✔ full text)** for gas amounts. Its effect on espresso flow is not measured | [Smrke et al. 2018 J. Agric. Food Chem. 66:5293](https://pages.uoregon.edu/chendon/coffee_literature/old_literature/2018%20J.%20Agric.%20Food%20Chem.,%20Offgassing%20roasted%20coffee.pdf) |
| **Bean density / altitude** | Denser → **finer** | Harder beans fracture into fewer fines. Roast changes density far more than origin does | **Plausible (weak)**. No grind data | [Roast Magazine](https://www.roastmagazine.com/stories/beyond-elevation) |
| **Origin & processing** | Practitioners: natural **coarser** than washed | Uman 2016 **✔ full text**: 4 coffees (Guatemala W, El Salvador W, Tanzania W, Ethiopia N), all Agtron 59–68, on one EK43 with Turkish burrs at setting 2.7, gave "a very similar grind distribution". The two pairs differed slightly (fines cut-off 76.4 ± 3.5 vs 69.6 ± 3.1 µm). Only **one** natural, roasted lighter (filter, Agtron 68), so process is confounded with roast | **Folklore → plausible** for a flow effect; any effect would come from solubility, not particle size | [Uman 2016 PDF](https://pages.uoregon.edu/chendon/publications/2016/26.%20Sci.%20Rep.,%20Grinding.pdf); [Clive V](https://clivecoffee.com/blogs/learn/your-coffee-bag-can-help-you-be-a-better-barista) |
| **Species** (robusta) | Unknown | Ground Robusta degassed more than Arabica (3.9 vs 3.0 mg/g, Smrke 2018 ✔) | **Unknown** for grind | as above |
| **Days since roast / CO₂** | **Conflicting** for very fresh beans (slow vs fast and erratic). Within a bag, shots speed up over time → **finer** | CO₂ time-scales of ~1–2 weeks at 35 °C (likely slower at room temperature), and darker roasts carry ~3.7× more gas. Smrke 2018 also notes some CO₂ is "bound" and released only on wetting, which explains residual crema in old coffee. **No controlled study of CO₂ vs espresso flow found** (two searches this pass). Barista Hustle's 3-day vs 3-month test found no significant total-time difference **[P]** | **Plausible** for drift; **weak/conflicting** for the fresh-bean sign; **plausible** that the effect scales with roast darkness | [Smrke 2018 ✔](https://pages.uoregon.edu/chendon/coffee_literature/old_literature/2018%20J.%20Agric.%20Food%20Chem.,%20Offgassing%20roasted%20coffee.pdf); [Barista Hustle P](https://www.baristahustle.com/?p=215108); [SCA Coffee Decoded P](https://sca.coffee/sca-news/coffee-decoded-9-fresh-coffee); [home-barista F](https://www.home-barista.com/coffees/why-coffee-needs-to-rest-before-making-espresso-t1289-60.html) |
| **Bean temperature** | Cold beans → **finer and narrower** grind → slower at the same setting → set **coarser**. Warm burrs → coarser → faster | Uman 2016 **✔ full text**: cooling from 20 °C to −196 °C cut the modal particle size by **31 %**. The distribution narrows, with the **biggest change between 20 °C and −19 °C** (freezer). The fines cut-off was 70 ± 3 µm at 20 °C, 73 at −19 °C, 63 at −79 °C and 61 at −196 °C. The authors *propose* (not measured) that cafés grind finer through the day because warm burrs produce coarser particles | **Established** for particle size; **plausible** for shot time. Direction is disputed by one retailer (Papel says grind finer); forum users say coarser | [Uman 2016 PDF](https://pages.uoregon.edu/chendon/publications/2016/26.%20Sci.%20Rep.,%20Grinding.pdf); [home-barista F](https://www.home-barista.com/tips/frozen-coffee-beans-grind-from-freezer-or-room-temperature-t54143.html); [BeanScene grind temperature P](https://www.beanscenemag.com.au/how-grind-temperature-impacts-extraction) (excerpt: no significant correlation of grind temperature with shot weight); Pignatone 2026 not readable |
| **Decaf** | **Conflicting** | – | **Folklore** | [Complete Home Barista V](https://completehomebarista.com/faqs/decaf-health/does-decaf-adjust-grind-or-time/) |
| **Blend** | No direction | A blend's particle sizes are a mix of its components' | **Plausible** (variance) | [Scott Rao P](https://www.scottrao.com/blog/2021/3/8/solubility-matching-and-blending-coffee) |
| **Moisture, bean size, variety** | Unknown | – | No evidence | – |

---

## 3. Non-bean factors that confound grind

| Factor | Effect | Evidence |
|---|---|---|
| **Grinder burr geometry** | Particle-size distributions are bimodal (fines + boulders) on flat burrs (EK43 ✔ Cameron, Uman; Vertical 63 ✔ Smrke). Fines share at a given median depends on grinder technology | Bimodality **established**. The grinder-dependence claim comes from Eiermann et al. 2020 (capsules, cited by Smrke 2024; not read) |
| **Zero point / dial offset** | Every machine has an offset. On the Barista Express the **inner (upper) burr shifts the whole outer-dial range** | **Established in practice** (§3.1) |
| **Non-linearity near zero** | The fines share rises faster as the gap closes (Smrke: 2nd-order polynomial ✔). Near burr contact, flow clogs (Cameron ✔) | **Established** in two lab datasets |
| **Burr / grinder heat** | Warm burrs → coarser (Uman hypothesis) → shots speed up through a session | **Plausible** ([BeanScene P](https://www.beanscenemag.com.au/why-grinds-become-coarser-when-the-grinder-heats-up-and-its-impact-on-extraction-speed)) |
| **Dose and basket** | Dose changes puck height and porosity. Cameron's model: at fixed 40 g out, raising the dose from 16 to 24 g lowers predicted EY by ~4–6 points at a given setting (≈5.6 at GS 1.1, ≈3.6 at GS 2.3; fig-read, Fig. 3A) | Direction **established** |
| **Tamp force** | No appreciable effect on time or EY across the range tested (Cameron ✔) | **Established** for one café setup. Don't model tamp |
| **Puck prep / channeling** | Gets worse at fine settings: EY deficit up to 13 % and larger scatter in shot time | **Established** (Cameron ✔; Lee 2023 abstract) |
| **Pressure** | At fixed ratio, lower pressure → higher EY (Cameron model, Fig. 3B). Flow saturates near 9 bar (poroelastic, abstract) | **[PR]** |
| **Water temperature** | Higher temperature raises extraction and interacts with grind | **[PR]** Schmieder 2023 (abstract) |

### 3.1 Breville/Sage Barista Express grinder: what is (and isn't) known

All from **search excerpts** of vendor, practitioner and forum pages. The hosts were blocked, so nothing was read in full and **nothing here is peer reviewed**.

| Fact | Value | Source / strength |
|---|---|---|
| Burr type | Stainless-steel **conical** burrs ("precision conical burr grinder") | Breville product pages **[V]** |
| Outer dial | **16 settings** on the original BES870/BES870XL. The *Barista Express Impress* (BES876) uses a **25-setting** dial, so don't mix up guidance | Breville CA page, notice-facile listing **[V]**; Complete Home Barista **[P]** |
| Inner (upper) burr | Numbered upper-burr carrier, moved one number at a time (remove hopper, lift burr, move the handle one number). Moving it finer extends the range in the fine direction. **Older units have a non-adjustable upper burr.** Perc Coffee says "most Barista Express machines need a grinder burr calibration of 2" (ambiguous wording, unverified) | Breville manual excerpt (manualslib) **[V]**; Seattle Coffee Gear **[V]**; Perc Coffee **[V/P]** |
| Inner vs outer interaction | A higher inner number leaves less fine range on the outer dial (forum explanation). **No published ratio** of outer steps per inner step | home-barista **[F]** |
| Microns per step | **Not published, not found.** Micron tables online are for the Barista *Pro*, and their own author warns they don't transfer to the Express | Complete Home Barista **[P]** |
| Seconds per step | "about **3 s** per step" (Perc Coffee). Another source says 5–10 s per setting. Consistent with the §6.2 picture of a step being worth more seconds when the shot is slow | **[V/P]** |
| Basket | 54 mm portafilter | Breville **[V]** |
| Particle-size data for this grinder | **None found**. Informal sieve tests exist only for Breville's standalone grinders (Dose Control Pro) | CoffeeGeek **[P]** |

Implication: Beanz cannot convert Barista Express clicks to microns from the literature. It must learn the per-machine step→time slope and offset. An inner-burr change is a **re-zero event**.

---

## 4. Existing formulas, models and tools

- **Darcy + Kozeny–Carman:** good for direction and shape, not for absolute times.
- **Cameron 2020 ✔:** a continuum extraction model fitted to EK43 data. Fitted parameters: D_s = 6.25 × 10⁻¹⁰ m²/s; rate constant k = 6 × 10⁻⁷ (units garbled in the PDF text, so treat as unverified). Bed volume fraction 0.8272 (taken from Moroney). It predicts EY, not grind settings, and only for homogeneous flow.
- **Smrke 2024 ✔:** an empirical model predicting time from fines share and X50 (2nd-order polynomial). It needs measured particle sizes, which a home user doesn't have.
- **Published bean→grind predictors:** **none found** (unchanged).
- **Setting → time shape:** now has two lab datasets (§6.2).

---

## 5. Taste diagnostics

- "Sour = under, bitter = over" is barista guidance **[P]**. Cameron restates the SCA 17–23 % band ✔. Cameron also notes that clogged (fine) shots can taste "both bitter and acidic" ✔.
- **Guinard et al. 2023 [PR] ✔ full text** ([J. Food Sci. 88:2168](https://pages.uoregon.edu/chendon/coffee_literature/coffee_lit_rev/2024_ep14_brew_control_chart_lance_hedrick.pdf); funded by the SCA "with underwriting from Breville"). **Drip coffee only.**
  - Sensory chart: acid/sour, citrus and red fruit at **high TDS + low extraction**. Bitter, astringent and roasted at **high TDS + high extraction**.
  - **Two consumer segments:** **57 %** liked low TDS with liking peaking at **18 % extraction** (they dislike bitter and sour). **43 %** had a saddle: they liked low-extraction/medium-high-TDS (sour, fruity) *and* high-extraction/medium-TDS (roasted) coffees.
  - So at a fixed ratio, sour does lean toward low extraction, but strength drives it too. People differ.
- Reliability for Beanz: **plausible** direction for taste tags, **weak** magnitude. Channeled shots can be sour *and* bitter.

---

## 6. Implications for the Beanz model

### 6.0 Changes to §6 since first pass (action list for `prediction-model`)

1. **Functional form (§6.2): downgrade "switch to log-time" to "test both".** Cameron's lab data is linear over 24–38 s, while Smrke's is convex over 9–66 s. Keep a linear-in-`u` baseline and a log-time candidate,
   and choose by the eval **and** by the owner's history. Whichever wins, **cap a single correction at ≈4 steps** (assumption) and use a damped step after big misses.
2. **Simulator truth (§6.3):** replace "power law with p ~ U(1.5, 2.5)" with a **blend** `t = (1−c)·linear + c·loglinear` with c ~ U(0, 1). Both are calibrated to the same target time and slope.
   Add an optional **"cliff" scenario**: the steepest slope near target, and a plateau of ~60–70 s with high variance at very fine settings (Smrke/Cameron clogging).
3. **Noise:** multiplicative, CV ≈ **5 %** near target, rising to **≈10 %** at settings finer than the clog point (Cameron Fig. 4A error bars, Smrke replicate spread; both fig-read).
4. **Fresh-bean effect:** make it **roast-dependent**. Amplitude ∝ CO₂ ratio light : medium : dark ≈ **1 : 2 : 3.7** (2.7 / 5.6 / 10.0 mg/g, Smrke 2018), decaying as exp(−days/τ) with **τ ≈ 7–21 days**. Keep the **sign uncertain** (a scenario for each sign).
5. **Roast prior:** keep the direction (light finer). Widen the prior sd to **1.5 steps** (magnitude unknown, and practitioner data hint it could be large). In the simulator, draw the true roast effect with the correct sign ~90 % of the time.
6. **Process prior:** the evidence against a particle-size effect is weaker than stated before (one natural in Uman 2016). Keep natural +0.3 (coarser) at sd 0.5, unchanged otherwise.
7. **New scenarios:** **frozen beans** (finer-acting by 0.5–1.5 steps, assumption, direction from Uman 2016). **Warm grinder** (back-to-back shots drift faster, magnitude unknown). **Inner-burr change** (re-zero: intercept jumps, slope kept).
8. **Don't model tamp force** (Cameron: no appreciable effect). Do model dose.
9. **Taste simulator:** two preference clusters at **57 % / 43 %** (Guinard 2023, drip). Cluster A has its sweet spot at a mid extraction. Cluster B tolerates both sour/fruity and roasted. Below the clog point, add a sour+bitter "uneven" tag probability growing with fineness (EY deficit 2.6 / 6.1 / 13.1 % at 1 / 2 / 3 increments past the peak, Cameron).
10. **Darcy constants:** use the 54 mm basket (A = 2.29 × 10⁻³ m²) if any physics constants are used.

### 6.1 Ranked label-derivable features

Magnitudes are **hand-set priors**, in Barista Express steps (16-position dial = 15 intervals; `u` = fraction of scale), with k ≈ 3 s/step near 27 s. "Finer" = negative.

| Rank | Feature | Prior direction | Prior mean (sd) | Evidence | Notes vs MODEL.md §3.2 |
|---|---|---|---|---|---|
| 1 | **Same coffee / roaster** | reuse past dial-in | near-observation, sd ≈ 0.5 step | strongest practical signal | Retrieval step before regression |
| 2 | **`roastLevel`** | light finer | ±1 step at the extremes, **sd 1.5** (was 1) | direction plausible→established; magnitude unknown | Widened sd (changed) |
| 3 | **`intendedUse`** (filter/omni) | finer (roast proxy) | −0.5, sd 1 | plausible | Only when roast is missing |
| 4 | **Bag age × roast** | drift faster over time → finer; fresh-bean sign unknown | drift learned per user; fresh window (<~14 d) mean 0, sd 1.5 steps × roast factor (light 0.5, medium 1, dark 1.5); noise ×1.5 | gas amounts ✔; flow effect unmeasured | **Changed:** freshness interacts with roast |
| 5 | **`process`** | natural/honey coarser | natural +0.3, honey +0.15 (sd 0.5) | folklore→plausible | Sign conflict with MODEL.md (−0.3) remains; let ridge decide |
| 6 | **`isDecaf`** | unknown | 0 (sd 1) | contradictory | – |
| 7 | **`robustaPct`** (new) | unknown | 0 (sd 0.5) | Robusta degasses more | similarity key |
| 8 | **`altitudeM`** | higher finer | −0.2 per +500 m above 1500 m (sd 0.3) | weak | often missing |
| 9 | `tastingNotes`, `origin`, `variety`, `isBlend` | none | similarity keys only | weak | – |

### 6.2 Functional form: setting → time

**Evidence (new this pass):**

| Dataset | Range | What it shows | Fits (my arithmetic on fig-read points) |
|---|---|---|---|
| Cameron 2020 ✔ (EK43 dial 1.1–2.3, 6 bar, 20→40 g) | 24–38 s (×1.6) | Paper: "the relationship between shot time [and grind setting] is linear", R² = 0.995 (the caption says "inversely proportional", but the plotted fit is a straight line) | linear R² 0.994 · log-linear 0.989 · pure 1/GS 0.94. Slope ≈ **−11.4 s per 1.0 GS** |
| Smrke 2024 ✔ (Vertical 63, burr gap 160–250 µm, 9 bar, 20→40 g) | ≈9–66 s (×7) | Times (mean of replicates, fig-read from Fig. 7): 250 µm ≈ 9 s, 210 ≈ 20, 190 ≈ 25, 180 ≈ 45, 170 ≈ 57, 160 ≈ 66 s | linear R² 0.84 · **log-linear R² 0.96** (≈ ×1.25 time per 10 µm finer) · power law in gap R² 0.96. Shape is S-like: steepest at 190→180 µm, flattening at 170→160 µm |

**Reading:** inside a ±1.5× time window, linear and log-linear are indistinguishable. Across a wide window, the curve is convex, with a possible plateau at very fine settings (flow saturation/clogging).
The physics derivation (κ ∝ d², d ∝ gap) still points toward convexity, but the power-law exponent is **not identifiable** without knowing the true zero.
Fitted to Smrke with an assumed zero offset of 0 / 100 / 120 µm, it gives p ≈ 4.6 / 2.3 / 1.8 (my arithmetic). So don't fix p.

**Recommendation (changed):**
```
baseline:   t36 = a − k·u                                  (current)
candidate:  ln(t36 − δ) = α − β·u     (δ ≈ 6 s; seconds/step = β_step·(t − δ))
```
- With β_step ≈ 0.143 (3 s/step at 27 s): 1.7 s/step at 18 s, 4.9 s/step at 40 s, 7.7 s/step at 60 s (my arithmetic).
- **First-shot correction from a 60 s choke:** linear says 11 steps coarser, log says 6.6. Real data could sit anywhere between them (Cameron-like vs Smrke-like). **Cap at ≈4 steps per move** and re-measure. This is safe under both forms.
- Pick between the forms with (a) the eval using the blended simulator truth (§6.3) and (b) the owner's legacy Barista Express history (§7 Q1). Fit noise in log units if the log form wins.

### 6.3 Simulator (`packages/model/src/eval/`)

| Current assumption (MODEL.md §2) | Proposed | Why |
|---|---|---|
| `t = a − k·setting` | Truth `t = (1−c)·[t* − k(s−s*)] + c·[δ + (t*−δ)·exp(−β_step(s−s*))]`, c ~ U(0,1), plus a "cliff" scenario (plateau ~60–70 s, CV 10 %, at s < s* − 3). Per-machine offset s₀ | Cameron linear ✔, Smrke convex ✔ |
| Noise σ = 1 s additive | Multiplicative CV ≈ 5 % near target, ≈ 10 % finer than the clog point, + 0.5 s additive | Fig-read scatter, both studies |
| Channeling 5 % flat | Uneven-extraction probability rising with fineness (e.g. 3 % at target → 15 % at −3 steps). When it fires: faster or erratic time, and taste tagged sour+bitter | Cameron EY deficit 2.6 / 6.1 / 13.1 % |
| Ideal setting = roast mean ± N(0,1) | True feature effects drawn around the priors, with sign uncertainty for process/decaf/fresh; roast sign correct ~90 % | Tests the ridge |
| Aging −0.2 s/shot | Days-based: fresh effect A·r·exp(−days/τ), r = roast factor (1 : 2 : 3.7), τ ~ U(7, 21) d, sign ±; plus a slow per-user drift | Smrke 2018 ✔ |
| Taste from time only | Taste from simulated EY/TDS; 2 clusters at 57/43; ~20 % tag confusion (assumption) | Guinard 2023 ✔ |
| – | Scenarios: frozen beans (−0.5 to −1.5 steps effective), warm grinder (drift within a session), inner-burr re-zero, dose changes; **no** tamp effect | Uman ✔, Cameron ✔ |

### 6.4 Draft extraction fields (MODEL.md §4)

Unchanged from the first pass: keep `roaster`, `name`, `roastLevel`, `roastDate`, `process`, `isDecaf`, `isBlend`, `components`, `tastingNotes`, `origin`/`region`/`variety` (similarity), `altitudeM` (low weight).
Add `robustaPct`, `roastDegreeNumeric` (Agtron/Colorette when printed: Uman and Smrke both report roast colour numerically, so roasters that print it give a much better roast measure), and optional `decafMethod`.
Per-machine settings to ask once: **inner burr setting** (and log changes as re-zero events), basket size, typical dose, frozen storage yes/no.

### 6.5 What only the feedback loop can learn

The machine zero and inner-burr offset; the step→time curve (linear vs convex, where it clogs); dose and puck-prep noise; the user's preferred time and taste cluster;
the sign and size of the fresh-bean effect for their roasters; the true size of roast and process effects; freezing and warm-grinder effects.
**Don't rely on** process, decaf, altitude or variety for more than ~0.5 step without user data.

---

## 7. Open questions

1. **Linear vs log on a Barista Express.** Lab data now shows both shapes depending on range. Test on the owner's legacy `beanz.v1` history; this is still the cheapest high-value check. (No owner data is in the repo.)
2. **Roast effect in steps:** practitioner data shows big particle-size differences, but there's no setting-level study.
3. **Fresh-bean sign on espresso flow:** no controlled study found in two searches.
4. **Barista Express microns per step / inner-to-outer ratio:** not published. The only way to get it is measurement (sieve or laser diffraction) or user data.
5. Process and decaf directions (unchanged).

## 8. Sources: full-text status

| Source | Status |
|---|---|
| Cameron et al. 2020 *Matter* 2:631 | ✔ read ([uoregon PDF](https://pages.uoregon.edu/chendon/publications/2020/74.%20Matter,%20Espresso%20extraction.pdf)); the Supplemental Information was not read |
| Smrke, Eiermann & Yeretzian 2024 *Sci. Rep.* 14:5612 | ✔ read ([uoregon mirror](https://pages.uoregon.edu/chendon/coffee_literature/coffee_lit_rev/2024_ep1_fines_nicole_battefeld-montgomery.pdf)); the Supplementary flow profiles were not read |
| Uman et al. 2016 *Sci. Rep.* 6:24483 | ✔ read ([uoregon PDF](https://pages.uoregon.edu/chendon/publications/2016/26.%20Sci.%20Rep.,%20Grinding.pdf)) |
| Guinard et al. 2023 *J. Food Sci.* 88:2168 | ✔ read ([uoregon mirror](https://pages.uoregon.edu/chendon/coffee_literature/coffee_lit_rev/2024_ep14_brew_control_chart_lance_hedrick.pdf)) |
| Smrke et al. 2018 *J. Agric. Food Chem.* 66:5293 (new) | ✔ read ([uoregon mirror](https://pages.uoregon.edu/chendon/coffee_literature/old_literature/2018%20J.%20Agric.%20Food%20Chem.,%20Offgassing%20roasted%20coffee.pdf)) |
| Schmieder 2023 (PMC10418593) | ✗ PMC serves reCAPTCHA; MDPI blocked |
| Poroelastic espresso (arXiv 2512.21528 / Phys. Fluids 2026) | ✗ arXiv blocked |
| Lee, Smith & Arshad 2023 (arXiv 2206.12373) | ✗ arXiv blocked |
| Corrochano 2015 | ✗ Birmingham repository blocked |
| Pignatone 2026 *Appl. Sci.* 16:4886 | ✗ MDPI and flore.unifi.it blocked |
| Barista Express manual / Breville / home-barista / Seattle Coffee Gear | ✗ blocked; search excerpts only |
