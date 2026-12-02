import { describe, expect, test } from 'vitest';
import { BEAN_EXTRACTION, ExtractionValidationError, type JsonSchema } from '../src/index';
import { validateSchema } from '../src/extraction/validate';
import { roastLevelFromDegree } from '../src/extraction/normalise';
import { BeanCreate } from '../../shared/src/entities';
import { ScanResponse } from '../../shared/src/scan';
import { FEET, GERMAN, NOT_COFFEE, PARTLY_UNREADABLE, SPECIALTY, SUPERMARKET, TODAY, emptyFields } from './fixtures/extraction';

const run = (raw: unknown, today = TODAY) => BEAN_EXTRACTION.normalise(raw, { today });
const clone = <T>(x: T): T => structuredClone(x);

/** The result must drop straight into the /api/scan contract. */
function expectContract(out: ReturnType<typeof run>) {
  const scan = ScanResponse.parse({ profile: out.profile, confidence: out.confidence, mode: 'claude', warnings: out.warnings });
  expect(Object.keys(scan.confidence).sort()).toEqual(Object.keys(out.profile).sort());
  if (out.bean.name) expect(BeanCreate.safeParse(out.bean).success).toBe(true);
}

describe('BEAN_EXTRACTION shape', () => {
  test('exports exactly version, jsonSchema, systemPrompt, userPrompt, normalise', () => {
    expect(Object.keys(BEAN_EXTRACTION).sort()).toEqual(['jsonSchema', 'normalise', 'systemPrompt', 'userPrompt', 'version']);
    expect(BEAN_EXTRACTION.version).toBe(1);
    expect(BEAN_EXTRACTION.userPrompt).toContain('{{today}}');
    expect(BEAN_EXTRACTION.systemPrompt).not.toContain('{{today}}');
  });

  test('schema is strict-tool-use friendly: every object closed and fully required, no $ref or numeric/string constraints', () => {
    const walk = (s: JsonSchema, path: string) => {
      const json = s as Record<string, unknown>;
      for (const banned of ['$ref', '$defs', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'format']) {
        expect(json[banned], `${path} ${banned}`).toBeUndefined();
      }
      if (s.properties) {
        expect(s.additionalProperties, path).toBe(false);
        expect([...(s.required ?? [])].sort(), path).toEqual(Object.keys(s.properties).sort());
        for (const [k, v] of Object.entries(s.properties)) walk(v, `${path}.${k}`);
      }
      if (s.items) walk(s.items, `${path}[]`);
      s.anyOf?.forEach((b, i) => walk(b, `${path}|${i}`));
    };
    walk(BEAN_EXTRACTION.jsonSchema, '$');
    expect(JSON.parse(JSON.stringify(BEAN_EXTRACTION.jsonSchema))).toEqual(BEAN_EXTRACTION.jsonSchema);
  });

  test('every field carries value, confidence and evidence', () => {
    const fields = BEAN_EXTRACTION.jsonSchema.properties!.fields!.properties!;
    expect(Object.keys(fields)).toHaveLength(19);
    for (const f of Object.values(fields)) expect(f.required).toEqual(expect.arrayContaining(['value', 'confidence', 'evidence']));
  });

  test('typed fixtures validate against the schema', () => {
    for (const f of [SPECIALTY, SUPERMARKET, NOT_COFFEE, PARTLY_UNREADABLE, FEET]) {
      expect(validateSchema(BEAN_EXTRACTION.jsonSchema, f)).toEqual([]);
    }
  });
});

describe('validateSchema', () => {
  test('reports wrong types, bad enums, missing and extra keys', () => {
    const bad = clone(SPECIALTY) as unknown as Record<string, any>;
    bad.fields.process.value = 'fermented';
    bad.fields.netWeightG.value = '250g';
    delete bad.fields.region;
    bad.fields.extra = 1;
    const paths = validateSchema(BEAN_EXTRACTION.jsonSchema, bad).map((i) => i.path).sort();
    expect(paths).toEqual(['fields.extra', 'fields.netWeightG.value', 'fields.process.value', 'fields.region']);
  });
  test('anyOf: null and object altitude both valid, a string is not', () => {
    const alt = BEAN_EXTRACTION.jsonSchema.properties!.fields!.properties!.altitude!.properties!.value!;
    expect(validateSchema(alt, null)).toEqual([]);
    expect(validateSchema(alt, { min: 1, max: 2, unit: 'm' })).toEqual([]);
    expect(validateSchema(alt, '1800 m')).toHaveLength(1);
    expect(validateSchema(alt, { min: 1, max: 2, unit: 'km' })[0]!.path).toBe('unit');
  });
});

describe('normalise: fixtures', () => {
  test('typical specialty bag', () => {
    const out = run(SPECIALTY);
    expect(out.profile).toEqual({
      roaster: 'Square Mile Coffee Roasters',
      name: 'Konga',
      origin: 'Ethiopia',
      region: 'Yirgacheffe',
      altitudeM: 1950,
      variety: 'Heirloom',
      process: 'washed',
      roastLevel: 'light',
      roastDate: '2026-11-20',
      tastingNotes: ['jasmine', 'bergamot', 'peach'],
    });
    expect(out.extras).toMatchObject({
      altitudeRangeM: [1800, 2100],
      producer: 'Konga Washing Station',
      species: 'arabica',
      robustaPct: 0,
      roastDegree: 78,
      roastDegreeScale: 'agtron',
      roastLevelBasis: 'stated',
      isBlend: false,
      isDecaf: false,
      intendedUse: 'filter',
      netWeightG: 250,
      bestBeforeDate: null,
    });
    expect(out.confidence.roaster).toBe(0.97);
    expect(out.evidence.altitudeM).toBe('Altitude: 1800–2100 masl');
    expect(out.checkThis).toEqual([]);
    expect(out.warnings).toEqual([]);
    expect(out.bean).toMatchObject({ name: 'Konga', source: 'scan', isDecaf: false });
    expect(out.bean.extractionConfidence).toMatchObject({ roastLevel: 0.9, netWeightG: 0.95 });
    expectContract(out);
  });

  test('supermarket blend with only a best-before date', () => {
    const out = run(SUPERMARKET);
    expect(out.profile.roastDate).toBeNull();
    expect(out.extras.bestBeforeDate).toBe('2027-09-30');
    expect(out.profile.roastLevel).toBe('dark');
    expect(out.extras).toMatchObject({ roastLevelBasis: 'colour_or_scale', species: 'arabica_robusta', robustaPct: 30, isBlend: true, intendedUse: 'espresso', netWeightG: 1000 });
    expect(out.profile.origin).toBe('Brazil, Vietnam');
    expect(out.profile.altitudeM).toBeNull();
    expect(out.checkThis).toEqual([]);
    expectContract(out);
  });

  test('German label: hyphenated enum coerced, natural, dates kept', () => {
    const out = run(GERMAN);
    expect(out.labelLanguage).toBe('de');
    expect(out.profile).toMatchObject({ origin: 'Colombia', altitudeM: 1930, process: 'natural', roastLevel: 'medium_light', roastDate: '2026-11-14' });
    expect(out.extras).toMatchObject({ altitudeRangeM: [1930, 1930], bestBeforeDate: '2027-11-14', intendedUse: 'omni' });
    expect(out.evidence.roastDate).toBe('Röstdatum: 14.11.2026');
    expect(out.profile.tastingNotes).toEqual(['strawberry', 'dark chocolate', 'rum']);
    expectContract(out);
  });

  test('non-coffee photo: everything empty, warning first, nothing to check', () => {
    const cat = clone(NOT_COFFEE);
    cat.fields.name = { value: 'Whiskers', confidence: 0.9, evidence: 'collar tag' }; // even if the model fills something
    const out = run(cat);
    expect(out.isCoffeeBag).toBe(false);
    expect(Object.values(out.profile).every((v) => v === null || (Array.isArray(v) && v.length === 0))).toBe(true);
    expect(Object.values(out.confidence).every((c) => c === 0)).toBe(true);
    expect(Object.values(out.evidence).every((e) => e === null)).toBe(true);
    expect(out.checkThis).toEqual([]);
    expect(out.warnings[0]).toMatch(/not look like a bag of coffee/);
    expect(out.bean.name).toBeUndefined();
    expectContract(out);
  });

  test('partly unreadable label: low-confidence fields flagged, reasons warned', () => {
    const out = run(PARTLY_UNREADABLE);
    expect(out.unreadable).toEqual(['glare', 'cropped']);
    expect(out.checkThis.sort()).toEqual(['name', 'process', 'roastDate', 'tastingNotes']);
    expect(out.checkThis).not.toContain('roaster');
    expect(out.checkThis).not.toContain('region'); // empty fields aren't flagged
    expect(out.warnings).toContain('Part of the label could not be read (glare, cropped).');
    expect(out.profile.process).toBe('anaerobic');
    expectContract(out);
  });

  test('altitude range in feet → metres; roast level derived from Agtron', () => {
    const out = run(FEET);
    expect(out.extras.altitudeRangeM).toEqual([1585, 1890]); // 5200 ft, 6200 ft (swapped min/max)
    expect(out.profile.altitudeM).toBe(1738);
    expect(out.profile.roastLevel).toBe('medium');
    expect(out.extras.roastLevelBasis).toBe('roast_degree');
    expect(out.confidence.roastLevel).toBe(0.7);
    expect(out.evidence.roastLevel).toContain('derived from agtron 58');
    expect(out.extras.netWeightG).toBe(340);
    expectContract(out);
  });
});

describe('normalise: rules', () => {
  test('clamps confidences into [0, 1]', () => {
    const raw = clone(SPECIALTY);
    raw.fields.name.confidence = 1.7;
    raw.fields.roaster.confidence = -0.2;
    const out = run(raw);
    expect(out.confidence.name).toBe(1);
    expect(out.confidence.roaster).toBe(0);
    expect(out.checkThis).toContain('roaster');
  });

  test('rejects a roast date after today, keeps today itself', () => {
    const raw = clone(SPECIALTY);
    raw.fields.roastDate.value = '2026-12-03';
    const out = run(raw);
    expect(out.profile.roastDate).toBeNull();
    expect(out.confidence.roastDate).toBe(0);
    expect(out.warnings.join()).toMatch(/after today/);
    raw.fields.roastDate.value = TODAY;
    expect(run(raw).profile.roastDate).toBe(TODAY);
  });

  test('invalid calendar dates are dropped with a warning', () => {
    const raw = clone(SPECIALTY);
    raw.fields.roastDate.value = '2026-02-30';
    raw.fields.bestBefore = { value: '14.11.2027', confidence: 0.9, evidence: 'MHD 14.11.2027' };
    const out = run(raw);
    expect(out.profile.roastDate).toBeNull();
    expect(out.extras.bestBeforeDate).toBeNull();
    expect(out.warnings.filter((w) => /not a valid/.test(w))).toHaveLength(2);
  });

  test('very old roast date and best-before before roast date lower confidence', () => {
    const raw = clone(SPECIALTY);
    raw.fields.roastDate.value = '2023-05-01';
    const old = run(raw);
    expect(old.profile.roastDate).toBe('2023-05-01');
    expect(old.checkThis).toContain('roastDate');

    const raw2 = clone(SPECIALTY);
    raw2.fields.bestBefore = { value: '2026-11-01', confidence: 0.9, evidence: 'BB 01/11/26' };
    const out = run(raw2);
    expect(out.checkThis).toEqual(expect.arrayContaining(['roastDate', 'bestBeforeDate']));
  });

  test('implausible "m" altitude is read as feet; impossible altitudes dropped', () => {
    const raw = clone(SPECIALTY);
    raw.fields.altitude.value = { min: 5900, max: 5900, unit: 'm' };
    const ft = run(raw);
    expect(ft.profile.altitudeM).toBe(1798);
    expect(ft.checkThis).toContain('altitudeM');
    raw.fields.altitude.value = { min: 30000, max: 30000, unit: 'ft' };
    expect(run(raw).profile.altitudeM).toBeNull();
    raw.fields.altitude.value = { min: null, max: 1500, unit: 'm' };
    expect(run(raw).extras.altitudeRangeM).toEqual([1500, 1500]);
  });

  test('a roast level with basis "none" is kept but flagged', () => {
    const raw = clone(SPECIALTY);
    raw.fields.roastLevel = { value: 'light', confidence: 0.9, evidence: 'floral notes', basis: 'none' };
    const out = run(raw);
    expect(out.profile.roastLevel).toBe('light');
    expect(out.confidence.roastLevel).toBe(0.5);
    expect(out.checkThis).toContain('roastLevel');
  });

  test('a malformed field is dropped, not fatal', () => {
    const raw = clone(SPECIALTY) as unknown as Record<string, any>;
    raw.fields.process.value = 'fermented';
    const out = run(raw);
    expect(out.profile.process).toBeNull();
    expect(out.profile.roaster).toBe('Square Mile Coffee Roasters');
    expect(out.warnings.join()).toMatch(/Ignored "process"/);
  });

  test('envelope errors throw ExtractionValidationError; JSON strings are accepted', () => {
    expect(() => run(null)).toThrow(ExtractionValidationError);
    expect(() => run({ fields: emptyFields(), unreadable: [], labelLanguage: null })).toThrow(/isCoffeeBag/);
    expect(() => run({ isCoffeeBag: true, unreadable: [], labelLanguage: null, fields: 'x' })).toThrow(ExtractionValidationError);
    expect(run(JSON.stringify(SPECIALTY)).profile.name).toBe('Konga');
    expect(() => BEAN_EXTRACTION.normalise(SPECIALTY, { today: '02/12/2026' })).toThrow(RangeError);
  });

  test('strings trimmed and capped; tasting notes lowercased, deduped, max 20', () => {
    const raw = clone(SPECIALTY);
    raw.fields.roaster.value = '   ';
    raw.fields.name.value = `  ${'x'.repeat(300)} `;
    raw.fields.tastingNotes.value = Array.from({ length: 30 }, (_, i) => ` Note ${i} `);
    const out = run(raw);
    expect(out.profile.roaster).toBeNull();
    expect(out.profile.name).toHaveLength(160);
    expect(out.profile.tastingNotes).toHaveLength(20);
    expect(out.profile.tastingNotes[0]).toBe('note 0');
  });

  test('roastLevelFromDegree bands', () => {
    expect([80, 70, 60, 50, 30].map(roastLevelFromDegree)).toEqual(['light', 'medium_light', 'medium', 'medium_dark', 'dark']);
  });
});
