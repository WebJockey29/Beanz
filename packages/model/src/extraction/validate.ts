// Minimal validator for the JSON Schema subset used by BEAN_EXTRACTION_SCHEMA
// (type / enum / anyOf / properties / required / additionalProperties:false / items).
// No dependencies, so @beanz/model stays pure.

import type { JsonSchema } from './schema';

export interface SchemaIssue {
  /** JSON path, e.g. "fields.altitude.value.unit". "" is the root. */
  path: string;
  message: string;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? 'integer' : 'number') : 'nonfinite';
  return typeof v;
}

function typeMatches(actual: string, expected: string): boolean {
  if (expected === actual) return true;
  return expected === 'number' && actual === 'integer';
}

const join = (path: string, key: string | number) => (path === '' ? String(key) : `${path}.${key}`);

/** Validate `value` against `schema`; returns every issue found (empty = valid). */
export function validateSchema(schema: JsonSchema, value: unknown, path = ''): SchemaIssue[] {
  if (schema.anyOf) {
    const branches = schema.anyOf.map((s) => validateSchema(s, value, path));
    if (branches.some((b) => b.length === 0)) return [];
    // Report the branch whose top-level type matched (most informative), else a generic issue.
    const typed = schema.anyOf.findIndex((s) => {
      const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
      return types.some((t) => typeMatches(typeOf(value), t));
    });
    return typed >= 0 ? branches[typed]! : [{ path, message: `does not match any allowed shape (got ${typeOf(value)})` }];
  }

  const issues: SchemaIssue[] = [];
  const actual = typeOf(value);
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(actual, t))) {
      return [{ path, message: `expected ${types.join(' | ')}, got ${actual}` }];
    }
  }
  if (schema.enum && !schema.enum.includes(value as string)) {
    issues.push({ path, message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}` });
  }
  if (actual === 'object' && schema.properties) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) issues.push({ path: join(path, key), message: 'is required' });
    }
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties[key];
      if (sub) issues.push(...validateSchema(sub, v, join(path, key)));
      else if (schema.additionalProperties === false) issues.push({ path: join(path, key), message: 'is not allowed' });
    }
  }
  if (actual === 'array' && schema.items) {
    (value as unknown[]).forEach((item, i) => issues.push(...validateSchema(schema.items!, item, join(path, i))));
  }
  return issues;
}
