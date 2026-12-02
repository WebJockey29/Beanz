import { z } from 'zod';

const bool = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes');

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Postgres connection string (production). When unset, PGlite is used. */
  DATABASE_URL: z.string().optional(),
  /** PGlite data directory. Unset or 'memory://' = in-memory (data lost on exit). */
  PGLITE_DATA_DIR: z.string().default('./.data/pglite'),
  /** Apply pending migrations on server start. Default: on for PGlite, off for Postgres. */
  MIGRATE_ON_START: bool.optional(),
  /** Comma-separated list of browser origins allowed by CORS. */
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
  /**
   * 'dev'   = every request is the fixed dev user (local only).
   * 'token' = single-owner deployment: every /api request except GET /api/health must carry
   *           `Authorization: Bearer <APP_ACCESS_TOKEN>`; it then acts as the owner (the dev user id).
   * Real accounts (session/JWT) slot in here later.
   */
  AUTH_MODE: z.enum(['dev', 'token']).default('dev'),
  /** Long random secret (≥ 32 chars) required when AUTH_MODE=token. Worker secret, never committed. */
  APP_ACCESS_TOKEN: z.string().optional(),
  /** 'mock' returns a fixture extraction; 'claude' calls the vision model (phase 3). */
  VISION_MODE: z.enum(['mock', 'claude']).default('mock'),
  ANTHROPIC_API_KEY: z.string().optional(),
  SCAN_MAX_BYTES: z.coerce.number().int().positive().default(8 * 1024 * 1024),
});

export type Config = {
  nodeEnv: string;
  port: number;
  databaseUrl: string | undefined;
  pgliteDataDir: string | undefined;
  migrateOnStart: boolean;
  corsOrigins: string[];
  authMode: 'dev' | 'token';
  appAccessToken: string | undefined;
  visionMode: 'mock' | 'claude';
  anthropicApiKey: string | undefined;
  scanMaxBytes: number;
};

/** Loads apps/api/.env (if present) into process.env without overriding real env vars. Node only. */
export function loadDotEnv(path = '.env') {
  try {
    process.loadEnvFile(path);
  } catch {
    // No .env file: defaults apply.
  }
}

export function loadConfig(env: Record<string, unknown> = process.env): Config {
  // Treat empty strings as unset so `.env` lines like `DATABASE_URL=` behave. Non-strings are
  // Worker bindings (not config) and are ignored.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string' && v !== ''));
  const e = EnvSchema.superRefine((v, ctx) => {
    if (v.AUTH_MODE === 'token' && (v.APP_ACCESS_TOKEN ?? '').length < 32)
      ctx.addIssue({
        code: 'custom',
        path: ['APP_ACCESS_TOKEN'],
        message: 'AUTH_MODE=token needs APP_ACCESS_TOKEN of at least 32 characters (e.g. `openssl rand -hex 32`)',
      });
  }).parse(cleaned);
  const dataDir = e.PGLITE_DATA_DIR === 'memory://' ? undefined : e.PGLITE_DATA_DIR;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    pgliteDataDir: dataDir,
    migrateOnStart: e.MIGRATE_ON_START ?? !e.DATABASE_URL,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    authMode: e.AUTH_MODE,
    appAccessToken: e.APP_ACCESS_TOKEN,
    visionMode: e.VISION_MODE,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    scanMaxBytes: e.SCAN_MAX_BYTES,
  };
}

/** Config for tests: in-memory DB, mock vision, no env leakage. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({ PGLITE_DATA_DIR: 'memory://' }), nodeEnv: 'test', ...overrides };
}
