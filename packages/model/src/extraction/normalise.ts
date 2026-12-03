// normalise(raw): vision-model output → contract shapes (docs/MODEL.md §6 "Extraction v1").
//
// - validates against BEAN_EXTRACTION_SCHEMA (envelope errors throw; a malformed field is
//   dropped to empty with a warning, so one bad field doesn't lose the whole scan),
// - clamps confidences to [0, 1], converts altitude ft → m, rejects roast dates after `today`,
// - maps to the `/api/scan` profile (BeanDraft) + per-field confidence, a Partial<Bean>,
//   extras the Bean contract doesn't hold yet, and the fields to flag "Check this" (< 0.6).

import type { BeanFields, Process, RoastLevel } from '../../../shared/src/entities';
import type { BeanDraft } from '../../../shared/src/scan';
import {
  BEAN_EXTRACTION_SCHEMA,
  EXTRACTION_VERSION,
  RAW_PROCESSES,
  RAW_ROAST_LEVELS,
  UNREADABLE_REASONS,
  type BrewMethod,
  type RawFieldName,
  type RoastDegreeScale,
  type RoastLevelBasis,
  type Species,
  type UnreadableReason,
} from './schema';
import { validateSchema, type SchemaIssue } from './validate';

/** Fields with a value and confidence below this are flagged "Check this" in the UI. */
export const CHECK_THRESHOLD = 0.6;
const FT_TO_M = 0.3048;
const MAX_ALTITUDE_M = 5000;
const OLD_ROAST_DAYS = 730;

export interface ExtractionExtras {
  isDecaf: boolean | null;
  producer: string | null;
  /** [min, max] in metres; min = max for a single printed value. */
  altitudeRangeM: [number, number] | null;
  species: Exclude<Species, 'unknown'> | null;
  /** Robusta share 0–100. */
  robustaPct: number | null;
  roastDegree: number | null;
  roastDegreeScale: RoastDegreeScale | null;
  /** What `profile.roastLevel` rests on ('none' when it is null). */
  roastLevelBasis: RoastLevelBasis;
  bestBeforeDate: string | null;
  isBlend: boolean | null;
  intendedUse: Exclude<BrewMethod, 'unknown'> | null;
  netWeightG: number | null;
}
export type ExtrasConfidenceKey = Exclude<keyof ExtractionExtras, 'roastLevelBasis'>;

export interface NormalisedExtraction {
  version: typeof EXTRACTION_VERSION;
  isCoffeeBag: boolean;
  unreadable: UnreadableReason[];
  labelLanguage: string | null;
  /** `ScanResponse.profile` (BeanDraft). */
  profile: BeanDraft;
  /** `ScanResponse.confidence`: keyed by every profile field. */
  confidence: Record<keyof BeanDraft, number>;
  /** Fields not (yet) in the Bean contract. */
  extras: ExtractionExtras;
  extrasConfidence: Record<ExtrasConfidenceKey, number>;
  /** Quoted label text per output field (profile and extras keys). */
  evidence: Record<string, string | null>;
  /** Output field names with a value but confidence < CHECK_THRESHOLD. */
  checkThis: string[];
  /** Ready-to-confirm Bean fields (`source: 'scan'`); `name` only when read. */
  bean: Partial<BeanFields>;
  /** Human-readable notes for `ScanResponse.warnings`. */
  warnings: string[];
}

export interface NormaliseOptions {
  /** Server date as YYYY-MM-DD (default: today in UTC). Roast dates after it are rejected. */
  today?: string;
}

export class ExtractionValidationError extends Error {
  constructor(readonly issues: SchemaIssue[]) {
    super(`Extraction output does not match the schema: ${issues.map((i) => `${i.path || '(root)'} ${i.message}`).join('; ')}`);
    this.name = 'ExtractionValidationError';
  }
}

// ---------------------------------------------------------------------------
// helpers

export function clampConfidence(c: unknown): number {
  return typeof c === 'number' && Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0;
}

function cleanString(s: unknown, max: number): string | null {
  if (typeof s !== 'string') return null;
  const t = s.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t.slice(0, max).trim();
}

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** Agtron / Colorette number → roast level (SCA tile bands; same bands as the system prompt). */
export function roastLevelFromDegree(value: number): RoastLevel {
  if (value >= 75) return 'light';
  if (value >= 65) return 'medium_light';
  if (value >= 55) return 'medium';
  if (value >= 45) return 'medium_dark';
  return 'dark';
}

interface Field {
  value: unknown;
  confidence: number;
  evidence: string | null;
  basis?: unknown;
}

/** Lenient pre-pass: hyphenated enums ("medium-light") → contract spelling, a JSON string → object. */
function coerce(raw: unknown): unknown {
  let r = raw;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return r;
    }
  }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return r;
  const out = structuredClone(r) as Record<string, unknown>;
  const fields = out.fields as Record<string, { value?: unknown }> | undefined;
  if (fields && typeof fields === 'object') {
    for (const key of ['roastLevel', 'process', 'species', 'brewMethod']) {
      const f = fields[key];
      if (f && typeof f === 'object' && typeof f.value === 'string') {
        f.value = f.value.trim().toLowerCase().replace(/[-\s]+/g, '_');
      }
    }
  }
  return out;
}

const EMPTY_FIELD: Field = { value: null, confidence: 0, evidence: null };

// ---------------------------------------------------------------------------

export function normalise(rawInput: unknown, options: NormaliseOptions = {}): NormalisedExtraction {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  if (!isIsoDate(today)) throw new RangeError(`normalise: today must be YYYY-MM-DD, got ${String(today)}`);

  const raw = coerce(rawInput);
  const issues = validateSchema(BEAN_EXTRACTION_SCHEMA, raw);
  const fatal = issues.filter((i) => i.path === '' || i.path === 'isCoffeeBag' || i.path === 'fields');
  if (fatal.length) throw new ExtractionValidationError(fatal);

  const r = raw as Record<string, unknown>;
  const warnings: string[] = [];
  const badFields = new Set<string>();
  for (const i of issues) {
    const m = /^fields\.([^.]+)/.exec(i.path);
    if (m) badFields.add(m[1]!);
  }
  const rawFields = r.fields as Record<string, Field>;
  const get = (name: RawFieldName): Field => {
    if (badFields.has(name)) return EMPTY_FIELD;
    const f = rawFields[name]!;
    return { ...f, confidence: clampConfidence(f.confidence), evidence: cleanString(f.evidence, 200) };
  };
  for (const name of badFields) {
    if (name in BEAN_EXTRACTION_SCHEMA.properties!.fields!.properties!) {
      warnings.push(`Ignored "${name}": the vision output was malformed.`);
    }
  }

  const unreadable = Array.isArray(r.unreadable)
    ? [...new Set((r.unreadable as unknown[]).filter((x): x is UnreadableReason => UNREADABLE_REASONS.includes(x as UnreadableReason)))]
    : [];
  const labelLanguage = cleanString(r.labelLanguage, 12)?.toLowerCase() ?? null;
  const isCoffeeBag = r.isCoffeeBag as boolean;

  const evidence: Record<string, string | null> = {};
  const conf: Record<string, number> = {};
  const set = <T>(key: string, value: T, f: Field, confidence = f.confidence): T => {
    evidence[key] = isCoffeeBag && !(value === null && f.value === null) ? f.evidence : null;
    conf[key] = isCoffeeBag ? confidence : 0;
    return value;
  };

  // --- strings
  const str = (name: RawFieldName, max: number) => {
    const f = get(name);
    return set(name, isCoffeeBag ? cleanString(f.value, max) : null, f);
  };
  const name = str('name', 160);
  const roaster = str('roaster', 120);
  const origin = str('origin', 120);
  const region = str('region', 120);
  const variety = str('variety', 160);
  const producer = str('producer', 160);

  // --- altitude (ft → m, range → midpoint)
  const altF = get('altitude');
  let altitudeRangeM: [number, number] | null = null;
  let altConf = altF.confidence;
  const alt = altF.value as { min: number | null; max: number | null; unit: 'm' | 'ft' } | null;
  if (isCoffeeBag && alt && (alt.min !== null || alt.max !== null)) {
    let lo = alt.min ?? alt.max!;
    let hi = alt.max ?? alt.min!;
    if (lo > hi) [lo, hi] = [hi, lo];
    let factor = alt.unit === 'ft' ? FT_TO_M : 1;
    if (alt.unit === 'm' && hi > MAX_ALTITUDE_M && hi * FT_TO_M <= MAX_ALTITUDE_M) {
      factor = FT_TO_M;
      altConf = Math.min(altConf, 0.5);
      warnings.push(`Altitude ${hi} "m" is implausible; read as feet.`);
    }
    const loM = Math.round(lo * factor);
    const hiM = Math.round(hi * factor);
    if (loM >= 0 && hiM <= MAX_ALTITUDE_M) altitudeRangeM = [loM, hiM];
    else warnings.push(`Ignored implausible altitude ${lo}–${hi} ${alt.unit}.`);
  }
  const altitudeM = set('altitudeM', altitudeRangeM ? Math.round((altitudeRangeM[0] + altitudeRangeM[1]) / 2) : null, altF, altConf);
  set('altitudeRangeM', altitudeRangeM, altF, altConf);

  // --- species / robusta
  const spF = get('species');
  const species = set('species', isCoffeeBag && spF.value !== 'unknown' ? (spF.value as ExtractionExtras['species']) : null, spF);
  const rpF = get('robustaPct');
  const rp = rpF.value as number | null;
  const robustaPct = set('robustaPct', isCoffeeBag && rp !== null ? Math.min(100, Math.max(0, Math.round(rp))) : null, rpF);

  // --- process
  const prF = get('process');
  const process = set(
    'process',
    isCoffeeBag && prF.value !== 'unknown' && RAW_PROCESSES.includes(prF.value as Process) ? (prF.value as Process) : null,
    prF,
  );

  // --- roast degree, then roast level (falls back to the degree)
  const rdF = get('roastDegree');
  const rd = rdF.value as { value: number; scale: RoastDegreeScale } | null;
  const rdOk = isCoffeeBag && rd !== null && rd.value > 0 && rd.value <= 150;
  if (isCoffeeBag && rd && !rdOk) warnings.push(`Ignored implausible roast degree ${rd.value}.`);
  const roastDegree = set('roastDegree', rdOk ? rd!.value : null, rdF);
  const roastDegreeScale = set('roastDegreeScale', rdOk ? rd!.scale : null, rdF);

  const rlF = get('roastLevel');
  let roastLevel: RoastLevel | null =
    isCoffeeBag && rlF.value !== 'unknown' && RAW_ROAST_LEVELS.includes(rlF.value as RoastLevel) ? (rlF.value as RoastLevel) : null;
  let basis: RoastLevelBasis = roastLevel ? ((rlF.basis as RoastLevelBasis) ?? 'none') : 'none';
  let rlConf = rlF.confidence;
  let rlEvidence = rlF.evidence;
  if (roastLevel && basis === 'none') {
    // A level with no stated basis is a guess: keep it but make the user check it.
    rlConf = Math.min(rlConf, 0.5);
    warnings.push('Roast level has no stated basis on the label; please check it.');
  }
  if (!roastLevel && roastDegree !== null && roastDegreeScale !== 'other') {
    roastLevel = roastLevelFromDegree(roastDegree);
    basis = 'roast_degree';
    rlConf = Math.min(rdF.confidence, 0.7);
    rlEvidence = `${rdF.evidence ?? `${roastDegree}`} (roast level derived from ${roastDegreeScale} ${roastDegree})`;
  }
  set('roastLevel', roastLevel, { ...rlF, value: roastLevel, evidence: rlEvidence }, roastLevel ? rlConf : rlF.confidence);

  // --- dates
  const date = (key: string, f: Field): string | null => {
    if (!isCoffeeBag || f.value === null) return null;
    if (!isIsoDate(f.value)) {
      warnings.push(`Ignored ${key} "${String(f.value)}": not a valid YYYY-MM-DD date.`);
      return null;
    }
    return f.value;
  };
  const rdtF = get('roastDate');
  let roastDate = date('roastDate', rdtF);
  let roastDateConf = rdtF.confidence;
  if (roastDate && roastDate > today) {
    warnings.push(`Ignored roast date ${roastDate}: it is after today (${today}).`);
    roastDate = null;
    roastDateConf = 0;
  } else if (roastDate && dayDiff(today, roastDate) > OLD_ROAST_DAYS) {
    warnings.push(`Roast date ${roastDate} is over two years ago; please check it.`);
    roastDateConf = Math.min(roastDateConf, 0.5);
  }
  set('roastDate', roastDate, rdtF, roastDateConf);

  const bbF = get('bestBefore');
  const bestBeforeDate = date('bestBefore', bbF);
  let bbConf = bbF.confidence;
  if (bestBeforeDate && roastDate && bestBeforeDate <= roastDate) {
    warnings.push(`Best-before ${bestBeforeDate} is not after the roast date ${roastDate}; please check both.`);
    bbConf = Math.min(bbConf, 0.5);
    roastDateConf = Math.min(roastDateConf, 0.5);
    conf.roastDate = roastDateConf;
  } else if (bestBeforeDate && bestBeforeDate < today) {
    warnings.push(`The best-before date ${bestBeforeDate} has passed.`);
  }
  set('bestBeforeDate', bestBeforeDate, bbF, bbConf);

  // --- booleans, notes, use, weight
  const bool = (key: string, f: Field) => set(key, isCoffeeBag && typeof f.value === 'boolean' ? f.value : null, f);
  const isDecaf = bool('isDecaf', get('isDecaf'));
  const isBlend = bool('isBlend', get('isBlend'));

  const tnF = get('tastingNotes');
  const notes = isCoffeeBag && Array.isArray(tnF.value) ? (tnF.value as string[]) : [];
  const tastingNotes = set(
    'tastingNotes',
    [...new Set(notes.map((n) => cleanString(n, 60)?.toLowerCase()).filter((n): n is string => !!n))].slice(0, 20),
    tnF,
  );

  const bmF = get('brewMethod');
  const intendedUse = set('intendedUse', isCoffeeBag && bmF.value !== 'unknown' ? (bmF.value as ExtractionExtras['intendedUse']) : null, bmF);

  const nwF = get('netWeightG');
  const nw = nwF.value as number | null;
  const nwOk = isCoffeeBag && nw !== null && nw > 0 && nw <= 5000;
  if (isCoffeeBag && nw !== null && !nwOk) warnings.push(`Ignored implausible net weight ${nw} g.`);
  const netWeightG = set('netWeightG', nwOk ? Math.round(nw!) : null, nwF);

  // --- assemble
  const profile: BeanDraft = { roaster, name, origin, region, altitudeM, variety, process, roastLevel, roastDate, tastingNotes };
  const extras: ExtractionExtras = {
    isDecaf,
    producer,
    altitudeRangeM,
    species,
    robustaPct,
    roastDegree,
    roastDegreeScale,
    roastLevelBasis: basis,
    bestBeforeDate,
    isBlend,
    intendedUse,
    netWeightG,
  };
  const pick = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, conf[k] ?? 0])) as Record<K, number>;
  const confidence = pick(Object.keys(profile) as (keyof BeanDraft)[]);
  const extrasConfidence = pick(
    (Object.keys(extras) as (keyof ExtractionExtras)[]).filter((k): k is ExtrasConfidenceKey => k !== 'roastLevelBasis'),
  );

  const values: Record<string, unknown> = { ...profile, ...extras };
  const checkThis = Object.keys(conf).filter((k) => {
    const v = values[k];
    const has = v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0);
    return has && conf[k]! < CHECK_THRESHOLD;
  });

  if (!isCoffeeBag) warnings.unshift('This photo does not look like a bag of coffee.');
  if (unreadable.length) warnings.push(`Part of the label could not be read (${unreadable.join(', ')}).`);

  const bean: Partial<BeanFields> = {
    roaster,
    origin,
    region,
    altitudeM,
    variety,
    process,
    roastLevel,
    roastDate,
    tastingNotes,
    source: 'scan',
    extractionConfidence: { ...confidence, ...extrasConfidence },
    ...(name !== null ? { name } : {}),
    ...(isDecaf !== null ? { isDecaf } : {}),
  };

  return {
    version: EXTRACTION_VERSION,
    isCoffeeBag,
    unreadable,
    labelLanguage,
    profile,
    confidence,
    extras,
    extrasConfidence,
    evidence,
    checkThis,
    bean,
    warnings,
  };
}
