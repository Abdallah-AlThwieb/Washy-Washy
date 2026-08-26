import { z } from 'zod';

/**
 * Fail-fast environment contract.
 *
 * The app refuses to boot if anything here is missing or malformed — a
 * mis-set secret must never become a runtime 500 in production.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  API_PREFIX: z.string().default('api'),
  /** Public origin of the API — used for webhook + tracking-link URLs. */
  PUBLIC_URL: z.string().url().default('http://localhost:8080'),
  /** Comma-separated allowed CORS origins (admin dashboard, tracking web page). */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  // ── Data stores ──────────────────────────────────────────────────────────
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  // ── Crypto ───────────────────────────────────────────────────────────────
  /** Access-token signing key. 64+ chars. Rotate via JWT_ACCESS_SECRET_PREVIOUS. */
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(60),
  /** 32-byte hex key for AES-256-GCM field encryption (access notes, national IDs). */
  FIELD_ENCRYPTION_KEY: z.string().length(64),
  /** Pepper mixed into OTP + IP hashes so a DB leak alone is not enough. */
  HASH_PEPPER: z.string().min(16),

  // ── Locale / business ────────────────────────────────────────────────────
  TZ: z.string().default('Asia/Amman'),
  DEFAULT_CURRENCY: z.string().length(3).default('JOD'),
  /** Jordan General Sales Tax, basis points. 1600 = 16%. */
  TAX_BPS: z.coerce.number().int().min(0).max(10000).default(1600),

  // ── OTP / SMS ────────────────────────────────────────────────────────────
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  OTP_LENGTH: z.coerce.number().int().min(4).max(8).default(6),
  /** In dev this short-circuits SMS and logs the code instead. */
  OTP_DEV_BYPASS_CODE: z.string().optional(),
  SMS_PROVIDER: z.enum(['none', 'unifonic', 'twilio', 'infobip']).default('none'),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().default('WASHYWASHY'),

  // ── Payments ─────────────────────────────────────────────────────────────
  /**
   * NOTE: Stripe cannot settle JOD to a Jordanian entity. HyperPay is the
   * production acquirer; STRIPE_SANDBOX exists for local testing only.
   */
  PAYMENT_PRIMARY_PROVIDER: z
    .enum(['HYPERPAY', 'EFAWATEERCOM', 'ZAIN_CASH', 'ORANGE_MONEY', 'CLIQ', 'STRIPE_SANDBOX'])
    .default('HYPERPAY'),
  HYPERPAY_BASE_URL: z.string().url().default('https://eu-test.oppwa.com'),
  HYPERPAY_ENTITY_ID: z.string().optional(),
  HYPERPAY_ACCESS_TOKEN: z.string().optional(),
  HYPERPAY_WEBHOOK_SECRET: z.string().optional(),
  ZAINCASH_MERCHANT_ID: z.string().optional(),
  ZAINCASH_SECRET: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** Allow cash-on-delivery bookings (ops toggle). */
  ENABLE_CASH_PAYMENTS: z.coerce.boolean().default(true),

  // ── Google Cloud / Firebase / Maps ───────────────────────────────────────
  GOOGLE_MAPS_SERVER_KEY: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  /** Base64-encoded service-account JSON. Injected from Secret Manager. */
  FIREBASE_SERVICE_ACCOUNT_B64: z.string().optional(),

  // ── Object storage (GCS in prod, MinIO locally) ──────────────────────────
  STORAGE_DRIVER: z.enum(['gcs', 's3', 'local']).default('local'),
  STORAGE_BUCKET: z.string().default('washy-proofs-dev'),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_ACCESS_KEY: z.string().optional(),
  STORAGE_SECRET_KEY: z.string().optional(),
  STORAGE_REGION: z.string().default('europe-west1'),
  /** Signed-URL lifetime for proof photos. */
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(600),

  // ── Observability ────────────────────────────────────────────────────────
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  SENTRY_DSN: z.string().optional(),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfiguration(): AppConfig {
  const parsed = EnvSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const cfg = parsed.data;

  // Production guard rails that a schema alone cannot express.
  if (cfg.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (cfg.OTP_DEV_BYPASS_CODE) problems.push('OTP_DEV_BYPASS_CODE must not be set');
    if (cfg.PAYMENT_PRIMARY_PROVIDER === 'STRIPE_SANDBOX')
      problems.push('STRIPE_SANDBOX cannot be the primary provider (no JOD settlement)');
    if (cfg.PAYMENT_PRIMARY_PROVIDER === 'HYPERPAY' && !cfg.HYPERPAY_ENTITY_ID)
      problems.push('HYPERPAY_ENTITY_ID is required');
    if (cfg.STORAGE_DRIVER === 'local') problems.push('STORAGE_DRIVER=local is not durable');
    if (cfg.CORS_ORIGINS.includes('*')) problems.push('Wildcard CORS origin is forbidden');
    if (problems.length) {
      throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    }
  }

  return cfg;
}

export const corsOrigins = (cfg: AppConfig): string[] =>
  cfg.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
