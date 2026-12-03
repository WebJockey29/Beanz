// Realistic vision-model outputs for extraction v1 tests (today = 2026-12-02).
import type { RawExtraction, RawFields } from '../../src/extraction';

export const TODAY = '2026-12-02';

const none = <T>(value: T) => ({ value, confidence: 0.1, evidence: null });

/** Every field empty: the base for partial fixtures. */
export function emptyFields(): RawFields {
  return {
    name: none(null),
    roaster: none(null),
    origin: none(null),
    region: none(null),
    producer: none(null),
    altitude: none(null),
    variety: none(null),
    species: none('unknown' as const),
    robustaPct: none(null),
    process: none('unknown' as const),
    roastLevel: { ...none('unknown' as const), basis: 'none' },
    roastDegree: none(null),
    roastDate: none(null),
    bestBefore: none(null),
    isDecaf: none(null),
    isBlend: none(null),
    tastingNotes: none([]),
    brewMethod: none('unknown' as const),
    netWeightG: none(null),
  };
}

/** Typical specialty bag: single origin, stated roast, roast date, Agtron printed. */
export const SPECIALTY: RawExtraction = {
  isCoffeeBag: true,
  unreadable: [],
  labelLanguage: 'en',
  fields: {
    name: { value: 'Konga', confidence: 0.95, evidence: 'KONGA' },
    roaster: { value: 'Square Mile Coffee Roasters', confidence: 0.97, evidence: 'SQUARE MILE COFFEE ROASTERS' },
    origin: { value: 'Ethiopia', confidence: 0.99, evidence: 'ETHIOPIA' },
    region: { value: 'Yirgacheffe', confidence: 0.92, evidence: 'Region: Yirgacheffe, Gedeo' },
    producer: { value: 'Konga Washing Station', confidence: 0.9, evidence: 'Konga Washing Station' },
    altitude: { value: { min: 1800, max: 2100, unit: 'm' }, confidence: 0.88, evidence: 'Altitude: 1800–2100 masl' },
    variety: { value: 'Heirloom', confidence: 0.85, evidence: 'Variety: Ethiopian Heirloom' },
    species: { value: 'arabica', confidence: 0.6, evidence: '100% Arabica' },
    robustaPct: { value: 0, confidence: 0.6, evidence: '100% Arabica' },
    process: { value: 'washed', confidence: 0.93, evidence: 'Process: Washed' },
    roastLevel: { value: 'light', confidence: 0.9, evidence: 'LIGHT ROAST', basis: 'stated' },
    roastDegree: { value: { value: 78, scale: 'agtron' }, confidence: 0.8, evidence: 'Agtron 78' },
    roastDate: { value: '2026-11-20', confidence: 0.9, evidence: 'Roasted on 20/11/26' },
    bestBefore: none(null),
    isDecaf: { value: false, confidence: 0.85, evidence: null },
    isBlend: { value: false, confidence: 0.8, evidence: 'Single origin' },
    tastingNotes: { value: ['Jasmine', 'Bergamot', 'Peach', 'jasmine'], confidence: 0.9, evidence: 'Jasmine · Bergamot · Peach' },
    brewMethod: { value: 'filter', confidence: 0.75, evidence: 'Filter roast' },
    netWeightG: { value: 250, confidence: 0.95, evidence: '250g' },
  },
};

/** Supermarket blend: only a best-before date, roast from a 1–5 strength scale. */
export const SUPERMARKET: RawExtraction = {
  isCoffeeBag: true,
  unreadable: [],
  labelLanguage: 'en',
  fields: {
    ...emptyFields(),
    name: { value: 'Classic Espresso Beans', confidence: 0.93, evidence: 'CLASSIC ESPRESSO BEANS' },
    roaster: { value: 'Tesco', confidence: 0.9, evidence: 'TESCO' },
    origin: { value: 'Brazil, Vietnam', confidence: 0.7, evidence: 'Origin: Brazil & Vietnam' },
    species: { value: 'arabica_robusta', confidence: 0.85, evidence: 'Arabica & Robusta blend 70/30' },
    robustaPct: { value: 30, confidence: 0.85, evidence: 'Arabica & Robusta blend 70/30' },
    roastLevel: { value: 'dark', confidence: 0.7, evidence: 'Strength 5 (marked on 1–5 scale)', basis: 'colour_or_scale' },
    bestBefore: { value: '2027-09-30', confidence: 0.9, evidence: 'BEST BEFORE END: 09/2027' },
    isDecaf: { value: false, confidence: 0.8, evidence: null },
    isBlend: { value: true, confidence: 0.9, evidence: 'blend' },
    tastingNotes: { value: ['dark chocolate', 'roasted nuts'], confidence: 0.85, evidence: 'Notes of dark chocolate & roasted nuts' },
    brewMethod: { value: 'espresso', confidence: 0.85, evidence: 'ESPRESSO BEANS' },
    netWeightG: { value: 1000, confidence: 0.95, evidence: '1kg ℮' },
  },
};

/** German label: hyphenated roast enum from a sloppy model, natural process, DD.MM.YYYY dates. */
export const GERMAN = {
  isCoffeeBag: true,
  unreadable: [],
  labelLanguage: 'de',
  fields: {
    ...emptyFields(),
    name: { value: 'Finca El Paraíso', confidence: 0.92, evidence: 'Finca El Paraíso' },
    roaster: { value: 'Rösterei Vier', confidence: 0.95, evidence: 'RÖSTEREI VIER' },
    origin: { value: 'Colombia', confidence: 0.96, evidence: 'Herkunft: Kolumbien' },
    region: { value: 'Cauca', confidence: 0.9, evidence: 'Region: Cauca' },
    altitude: { value: { min: 1930, max: 1930, unit: 'm' }, confidence: 0.85, evidence: 'Anbauhöhe: 1.930 m ü. M.' },
    variety: { value: 'Castillo', confidence: 0.88, evidence: 'Varietät: Castillo' },
    process: { value: 'natural', confidence: 0.9, evidence: 'Aufbereitung: Natural' },
    roastLevel: { value: 'medium-light', confidence: 0.85, evidence: '"Helle bis mittlere Röstung" (German: medium-light roast)', basis: 'stated' },
    roastDate: { value: '2026-11-14', confidence: 0.92, evidence: 'Röstdatum: 14.11.2026' },
    bestBefore: { value: '2027-11-14', confidence: 0.9, evidence: 'Mindestens haltbar bis: 14.11.2027' },
    isDecaf: { value: false, confidence: 0.85, evidence: null },
    isBlend: { value: false, confidence: 0.85, evidence: 'Single Origin' },
    tastingNotes: { value: ['strawberry', 'dark chocolate', 'rum'], confidence: 0.88, evidence: 'Erdbeere, Zartbitterschokolade, Rum' },
    brewMethod: { value: 'omni', confidence: 0.8, evidence: '"Filter & Espresso" (omni)' },
    netWeightG: { value: 250, confidence: 0.95, evidence: '250 g' },
  },
};

/** A photo of a cat. */
export const NOT_COFFEE: RawExtraction = {
  isCoffeeBag: false,
  unreadable: [],
  labelLanguage: null,
  fields: emptyFields(),
};

/** Glare + cropped bag: some fields read with low confidence, an ambiguous date. */
export const PARTLY_UNREADABLE: RawExtraction = {
  isCoffeeBag: true,
  unreadable: ['glare', 'cropped'],
  labelLanguage: 'en',
  fields: {
    ...emptyFields(),
    name: { value: 'Las Flores', confidence: 0.55, evidence: 'LAS FL…RES' },
    roaster: { value: 'Onyx Coffee Lab', confidence: 0.9, evidence: 'ONYX COFFEE LAB' },
    origin: { value: 'Colombia', confidence: 0.8, evidence: 'COLOMBIA' },
    process: { value: 'anaerobic', confidence: 0.45, evidence: 'ANAER… (partly hidden by glare)' },
    roastDate: { value: '2026-11-03', confidence: 0.5, evidence: '03/11 (ambiguous; most recent past reading)' },
    tastingNotes: { value: ['tropical fruit'], confidence: 0.5, evidence: 'TROPICAL FR…' },
  },
};

/** US bag: altitude range in feet, weight in ounces, roast degree only. */
export const FEET: RawExtraction = {
  isCoffeeBag: true,
  unreadable: [],
  labelLanguage: 'en',
  fields: {
    ...emptyFields(),
    name: { value: 'Huehuetenango', confidence: 0.94, evidence: 'HUEHUETENANGO' },
    roaster: { value: 'Counter Culture Coffee', confidence: 0.96, evidence: 'COUNTER CULTURE COFFEE' },
    origin: { value: 'Guatemala', confidence: 0.98, evidence: 'GUATEMALA' },
    altitude: { value: { min: 6200, max: 5200, unit: 'ft' }, confidence: 0.85, evidence: 'Elevation: 5,200–6,200 ft' },
    roastDegree: { value: { value: 58, scale: 'agtron' }, confidence: 0.9, evidence: 'Agtron 58' },
    roastDate: { value: '2026-11-26', confidence: 0.9, evidence: 'ROASTED 11/26/26' },
    netWeightG: { value: 340, confidence: 0.9, evidence: 'NET WT 12 OZ (340g)' },
  },
};
