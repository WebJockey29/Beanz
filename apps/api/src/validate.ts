import type { Context } from 'hono';
import type { z } from 'zod';
import { HttpError } from './errors';

export function formatIssues(issues: z.core.$ZodIssue[]) {
  return issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

export function parseWith<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issues = formatIssues(r.error.issues);
    const summary = issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
    throw new HttpError(400, 'validation_error', summary || 'Invalid input', issues);
  }
  return r.data;
}

/** Parse and validate a JSON request body. */
export async function jsonBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON');
  }
  return parseWith(schema, raw);
}
