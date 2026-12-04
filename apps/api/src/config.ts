import { z } from 'zod';

/** Default label-reading model (see docs/DECISIONS.md / HOSTING.md; override with VISION_MODEL). */
export const DEFAULT_VISION_MODEL = 'claude-opus-5-5';

const bool = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes');

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Postgres connection string (production). When unset, PGlite is used. */
  DATABASE_URL: z.string().optional(),
  /**
   * Postgres connection for migrations only (`npm run db:migrate`), when the app's DATABASE_URL goes
   * through a transaction pooler. Supabase: the Session pooler string (port 5432). Unset: DATABASE_URL.
   */
  DIRECT_DATABASE_URL: z.string().optional(),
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
  /**
   * 'mock' returns a fixture extraction; 'claude' calls the Claude vision model.
   * Unset: 'claude' when ANTHROPIC_API_KEY is set, else 'mock'. Production sets 'claude' explicitly
   * (wrangler.toml), so a missing key there is a 503 "scanning not set up", never fake data.
   */
  VISION_MODE: z.enum(['mock', 'claude']).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Claude model id for label reading. */
  VISION_MODEL: z.string().default(DEFAULT_VISION_MODEL),
  /** Reasoning effort for the label read (Opus 5.5 always thinks; effort is the cost/latency control). */
  VISION_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
  /** Per-attempt timeout of the vision call (ms); there is one retry. */
  VISION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  /** Real scans per user per UTC day (cost guard on a public URL). 0 disables scanning. */
  SCAN_DAILY_LIMIT: z.coerce.number().int().min(0).default(50),
  SCAN_MAX_BYTES: z.coerce.number().int().positive().default(8 * 1024 * 1024),
});

export type Config = {
  nodeEnv: string;
  port: number;
  databaseUrl: string | undefined;
  directDatabaseUrl: string | undefined;
  pgliteDataDir: string | undefined;
  migrateOnStart: boolean;
  corsOrigins: string[];
  authMode: 'dev' | 'token';
  appAccessToken: string | undefined;
  visionMode: 'mock' | 'claude';
  anthropicApiKey: string | undefined;
  visionModel: string;
  visionEffort: 'low' | 'medium' | 'high';
  visionTimeoutMs: number;
  scanDailyLimit: number;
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
    directDatabaseUrl: e.DIRECT_DATABASE_URL,
    pgliteDataDir: dataDir,
    migrateOnStart: e.MIGRATE_ON_START ?? !e.DATABASE_URL,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    authMode: e.AUTH_MODE,
    appAccessToken: e.APP_ACCESS_TOKEN,
    visionMode: e.VISION_MODE ?? (e.ANTHROPIC_API_KEY ? 'claude' : 'mock'),
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    visionModel: e.VISION_MODEL,
    visionEffort: e.VISION_EFFORT,
    visionTimeoutMs: e.VISION_TIMEOUT_MS,
    scanDailyLimit: e.SCAN_DAILY_LIMIT,
    scanMaxBytes: e.SCAN_MAX_BYTES,
  };
}

/** Config for tests: in-memory DB, mock vision, no env leakage. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({ PGLITE_DATA_DIR: 'memory://', VISION_MODE: 'mock' }), nodeEnv: 'test', ...overrides };
}
