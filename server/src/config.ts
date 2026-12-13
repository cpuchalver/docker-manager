import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(8080),
  DATABASE_URL: z.string().url(),
  /** Secret used to sign session tokens. */
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  /** 32-byte key (64 hex chars or base64) used to encrypt TLS material at rest. */
  ENCRYPTION_KEY: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  /**
   * Optional unattended bootstrap admin, created on first start when no user exists.
   * Without it, the first person to open the UI creates the admin account.
   */
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  /** Path of a Docker socket mounted into this container, offered as the "local" engine. */
  LOCAL_DOCKER_SOCKET: z.string().optional(),
  /** docker CLI (with the compose plugin) used to deploy stacks. */
  DOCKER_BIN: z.string().default('docker'),
  /** How often container metrics are sampled for the history charts. */
  METRICS_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
  /** Directory of the built frontend, served in production. */
  WEB_DIST: z.string().optional(),
  /** Mark auth cookie as Secure (set to false only for plain-HTTP local dev). */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${issues}`);
  }
  return parsed.data;
}
