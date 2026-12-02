// Bag-label extraction v1: the JSON Schema the vision model fills in (docs/MODEL.md §6).
//
// Written for Claude strict tool use / structured outputs: plain types, `enum`, `anyOf`,
// every property listed in `required`, `additionalProperties: false`, no `$ref`, and no
// numeric/string constraints (unsupported there; ranges are enforced by `normalise`).
//
// Shape: { isCoffeeBag, unreadable[], labelLanguage, fields: { <field>: { value, confidence, evidence } } }.
// Enum fields use "unknown" (never null) for "not printed"; other fields use null.

export const EXTRACTION_VERSION = 1 as const;

export const RAW_PROCESSES = ['washed', 'natural', 'honey', 'anaerobic', 'wet_hulled', 'other', 'unknown'] as const;
export const RAW_ROAST_LEVELS = ['light', 'medium_light', 'medium', 'medium_dark', 'dark', 'unknown'] as const;
export const ROAST_LEVEL_BASES = ['stated', 'colour_or_scale', 'roast_degree', 'none'] as const;
export const SPECIES = ['arabica', 'robusta', 'arabica_robusta', 'other', 'unknown'] as const;
export const ROAST_DEGREE_SCALES = ['agtron', 'colorette', 'other'] as const;
export const BREW_METHODS = ['espresso', 'filter', 'omni', 'other', 'unknown'] as const;
export const UNREADABLE_REASONS = [
  'blurry',
  'glare',
  'cropped',
  'too_small',
  'obstructed',
  'low_light',
  'label_not_visible',
  'other',
] as const;

export type RawProcess = (typeof RAW_PROCESSES)[number];
export type RawRoastLevel = (typeof RAW_ROAST_LEVELS)[number];
export type RoastLevelBasis = (typeof ROAST_LEVEL_BASES)[number];
export type Species = (typeof SPECIES)[number];
export type RoastDegreeScale = (typeof ROAST_DEGREE_SCALES)[number];
export type BrewMethod = (typeof BREW_METHODS)[number];
export type UnreadableReason = (typeof UNREADABLE_REASONS)[number];

export interface RawField<T> {
  value: T;
  confidence: number;
  evidence: string | null;
}

export interface RawAltitude {
  min: number | null;
  max: number | null;
  unit: 'm' | 'ft';
}

export interface RawRoastDegree {
  value: number;
  scale: RoastDegreeScale;
}

export interface RawFields {
  name: RawField<string | null>;
  roaster: RawField<string | null>;
  origin: RawField<string | null>;
  region: RawField<string | null>;
  producer: RawField<string | null>;
  altitude: RawField<RawAltitude | null>;
  variety: RawField<string | null>;
  species: RawField<Species>;
  robustaPct: RawField<number | null>;
  process: RawField<RawProcess>;
  roastLevel: RawField<RawRoastLevel> & { basis: RoastLevelBasis };
  roastDegree: RawField<RawRoastDegree | null>;
  roastDate: RawField<string | null>;
  bestBefore: RawField<string | null>;
  isDecaf: RawField<boolean | null>;
  isBlend: RawField<boolean | null>;
  tastingNotes: RawField<string[]>;
  brewMethod: RawField<BrewMethod>;
  netWeightG: RawField<number | null>;
}

/** What the vision model returns (validated by `normalise`). */
export interface RawExtraction {
  isCoffeeBag: boolean;
  unreadable: UnreadableReason[];
  labelLanguage: string | null;
  fields: RawFields;
}

export type RawFieldName = keyof RawFields;

// ---------------------------------------------------------------------------
// JSON Schema (draft 2020-12 subset)

export type JsonSchema = {
  $schema?: string;
  title?: string;
  description?: string;
  type?: JsonType | JsonType[];
  enum?: readonly (string | number | boolean | null)[];
  anyOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
};
type JsonType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

const CONFIDENCE: JsonSchema = {
  type: 'number',
  description:
    'Probability 0-1 that value is exactly what the label says. >=0.9 clearly printed; 0.6-0.9 printed but partly obscured, stylised or ambiguous; <0.6 uncertain; <=0.3 when value is null/unknown.',
};
const EVIDENCE: JsonSchema = {
  type: ['string', 'null'],
  description:
    'Verbatim label text the value came from, in the original language (max ~80 chars). Add a short note after the quote when the value was derived, e.g. "\\"Hell geröstet\\" (German: light roast)". null when nothing was found.',
};

function obj(properties: Record<string, JsonSchema>, description?: string): JsonSchema {
  return {
    type: 'object',
    ...(description ? { description } : {}),
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function field(value: JsonSchema, description: string, extra: Record<string, JsonSchema> = {}): JsonSchema {
  return obj({ value, confidence: CONFIDENCE, evidence: EVIDENCE, ...extra }, description);
}

const nullableString: JsonSchema = { type: ['string', 'null'] };
const nullableNumber: JsonSchema = { type: ['number', 'null'] };
const nullableBoolean: JsonSchema = { type: ['boolean', 'null'] };
const enumOf = (values: readonly string[]): JsonSchema => ({ type: 'string', enum: values });

export const BEAN_EXTRACTION_SCHEMA: JsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'BeanLabelExtraction',
  description: `Beanz bag-label extraction v${EXTRACTION_VERSION}. Only what is printed on the label; never guessed.`,
  ...obj({
    isCoffeeBag: {
      type: 'boolean',
      description:
        'true if the photo shows packaging (bag, tin, box) or the label/info card of whole-bean or ground roasted coffee. false otherwise (not coffee, capsules, instant coffee, a cup of coffee); then every field is null/unknown/[].',
    },
    unreadable: {
      type: 'array',
      items: enumOf(UNREADABLE_REASONS),
      description: 'Reasons parts of the label could not be read. [] when the label is fully legible.',
    },
    labelLanguage: {
      type: ['string', 'null'],
      description: 'ISO 639-1 code of the main label language, e.g. "en", "de". null if no readable text.',
    },
    fields: obj({
      name: field(nullableString, 'Product name of the coffee as printed (e.g. "Konga", "Espresso Blend No. 3"), not the roaster name.'),
      roaster: field(nullableString, 'Roasting company as printed.'),
      origin: field(
        nullableString,
        'Country of origin in English. Blends: the printed countries, comma-separated in label order.',
      ),
      region: field(nullableString, 'Growing region or sub-region as printed.'),
      producer: field(nullableString, 'Farm, estate, producer, cooperative or washing station as printed.'),
      altitude: field(
        {
          anyOf: [
            obj({
              min: nullableNumber,
              max: nullableNumber,
              unit: enumOf(['m', 'ft']),
            }),
            { type: 'null' },
          ],
        },
        'Growing altitude as printed. Range "1800-2100 masl" -> min 1800, max 2100; single value -> min = max. unit "ft" for ft/feet/pies, else "m" (m, masl, msnm, m ü. M.).',
      ),
      variety: field(nullableString, 'Cultivar(s) as printed, comma-separated.'),
      species: field(
        enumOf(SPECIES),
        'Coffee species. "arabica_robusta" when both are printed; "unknown" if not printed.',
      ),
      robustaPct: field(
        nullableNumber,
        'Robusta share 0-100 if printed ("80/20 Arabica/Robusta" -> 20, "100% Arabica" -> 0); else null.',
      ),
      process: field(enumOf(RAW_PROCESSES), 'Post-harvest process; "unknown" if not printed.'),
      roastLevel: field(
        enumOf(RAW_ROAST_LEVELS),
        'Roast level, only from explicit roast words, a printed colour descriptor or roast scale, or a printed roast-degree number; "unknown" otherwise.',
        { basis: { ...enumOf(ROAST_LEVEL_BASES), description: 'What roastLevel is based on; "none" when unknown.' } },
      ),
      roastDegree: field(
        {
          anyOf: [
            obj({ value: { type: 'number' }, scale: enumOf(ROAST_DEGREE_SCALES) }),
            { type: 'null' },
          ],
        },
        'Numeric roast colour only if printed (Agtron, Colorette, "roast degree 65"); else null.',
      ),
      roastDate: field(nullableString, 'Roast date as YYYY-MM-DD; never after today. null if not printed.'),
      bestBefore: field(nullableString, 'Best-before date as YYYY-MM-DD. null if not printed.'),
      isDecaf: field(nullableBoolean, 'true if the label says decaf in any language.'),
      isBlend: field(nullableBoolean, 'true for a blend, false for a single origin, null if unclear.'),
      tastingNotes: field(
        { type: 'array', items: { type: 'string' } },
        'Printed flavour notes, translated to English, lowercase, max 10. [] if none.',
      ),
      brewMethod: field(enumOf(BREW_METHODS), 'Brew method the label recommends; "unknown" if none.'),
      netWeightG: field(nullableNumber, 'Net weight in grams (12 oz -> 340, 1 lb -> 454, 1 kg -> 1000).'),
    }),
  }),
};
