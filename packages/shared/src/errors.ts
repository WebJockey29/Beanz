import { z } from 'zod';

export const ERROR_CODES = [
  'bad_request',
  'invalid_json',
  'validation_error',
  'unauthorized',
  'forbidden',
  'not_found',
  'already_exists',
  'payload_too_large',
  'unsupported_media_type',
  'not_a_coffee_bag',
  'scan_limit_reached',
  'scan_not_configured',
  'not_implemented',
  'service_unavailable',
  'upstream_error',
  'internal',
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** Every non-2xx API response body. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    /** Optional structured detail, e.g. Zod issues for `validation_error`. */
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

/** Thrown by the API client for any non-2xx response or network failure. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** status 0 = network failure (offline): queue and retry later. */
  get isNetworkError() {
    return this.status === 0;
  }
}
