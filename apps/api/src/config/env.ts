import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

// The only file that reads process.env (enforced by ESLint).

const MIN_JWT_SECRET_LENGTH = 64;
const MIN_IP_HASH_SECRET_LENGTH = 32;
const MIN_PROXY_SECRET_LENGTH = 32;

const required = z.string('is missing');
const optional = z.string().optional();

const integer = (min: number, max: number) =>
  required
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .refine((value) => value >= min && value <= max, `must be between ${min} and ${max}`);

const url = (protocols: string[]) =>
  required.refine(
    (value) => protocols.includes(parseUrl(value)?.protocol ?? ''),
    `must be a URL starting with ${protocols.map((protocol) => `${protocol}//`).join(' or ')}`,
  );

const webUrl = url(['http:', 'https:']);
const postgresUrl = url(['postgresql:', 'postgres:']);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production'], {
    error: ({ input }) =>
      input === undefined ? 'is missing' : 'must be development, test or production',
  }),
  PORT: integer(1, 65_535).prefault('4000'),
  APP_NAME: required,
  APP_URL: webUrl,
  APP_ORIGIN: webUrl.refine(
    (value) => parseUrl(value)?.origin === value,
    'must be an origin only, such as https://example.com, with no path or trailing slash',
  ),
  TRUST_PROXY_HOPS: integer(0, 10),

  DATABASE_URL: postgresUrl,
  DIRECT_DATABASE_URL: postgresUrl,
  REDIS_URL: url(['redis:', 'rediss:']).optional(),

  JWT_SECRET: required.min(
    MIN_JWT_SECRET_LENGTH,
    `must be at least ${MIN_JWT_SECRET_LENGTH} characters`,
  ),
  ACCESS_TOKEN_TTL_SECONDS: integer(60, 3_600).prefault('900'),
  REFRESH_TOKEN_TTL_DAYS: integer(1, 365).prefault('30'),
  IP_HASH_SECRET: required.min(
    MIN_IP_HASH_SECRET_LENGTH,
    `must be at least ${MIN_IP_HASH_SECRET_LENGTH} characters`,
  ),
  PROXY_SECRET: z
    .string()
    .min(MIN_PROXY_SECRET_LENGTH, `must be at least ${MIN_PROXY_SECRET_LENGTH} characters`)
    .optional(),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,

  S3_ENDPOINT: webUrl.optional(),
  S3_REGION: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_BUCKET_UPLOADS: optional,

  EMAIL_TRANSPORT: z.enum(['smtp', 'resend'], {
    error: ({ input }) => (input === undefined ? 'is missing' : 'must be smtp or resend'),
  }),
  SMTP_HOST: optional,
  SMTP_PORT: integer(1, 65_535).prefault('1025'),
  RESEND_API_KEY: optional,
  EMAIL_FROM: required,

  SENTRY_DSN: webUrl.optional(),
  IMPORT_PYTHON_BIN: z.string().default('python'),
  IMPORT_MAX_MEMORY_KB: integer(50_000, 10_000_000).prefault('300000'),
  LOG_LEVEL: z
    .enum(
      ['trace', 'debug', 'info', 'warn', 'error', 'fatal'],
      'must be trace, debug, info, warn, error or fatal',
    )
    .default('info'),
  // Set by Render: the commit that is running.
  RENDER_GIT_COMMIT: z.string().default('dev'),
});

export type Env = z.infer<typeof envSchema>;

/** Every variable the API knows. A test compares it with render.yaml. */
export const ENV_NAMES: string[] = Object.keys(envSchema.shape);

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

type EnvSource = Record<string, string | undefined>;

/** Lists every problem by variable name. Never contains a value, which could be a secret. */
export class EnvError extends Error {
  constructor(problems: Map<string, string>) {
    const lines = [...problems].map(([name, problem]) => `  - ${name}: ${problem}`);
    super(
      `The API can't start. Fix these environment variables (see .env.example):\n${lines.join('\n')}`,
    );
    this.name = 'EnvError';
  }
}

export function parseEnv(source: EnvSource): Env {
  // A blank value in a .env file means "not set".
  const env: EnvSource = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value?.trim()),
  );

  // The first problem found for a variable is the one shown.
  const problems = new Map<string, string>();
  const report = (name: string, problem: string) => {
    if (!problems.has(name)) problems.set(name, problem);
  };

  const result = envSchema.safeParse(env);
  for (const issue of result.error?.issues ?? []) report(issue.path.join('.'), issue.message);
  checkCombinations(env, report);
  if (env['NODE_ENV'] === 'production') checkProduction(env, report);

  if (!result.success || problems.size > 0) throw new EnvError(problems);
  return result.data;
}

/** Reads the real environment, plus apps/api/.env outside production. */
export function loadEnv(): Env {
  readEnvFile();
  return parseEnv(process.env);
}

/**
 * The connection the Prisma command line uses. It needs no other variable, so it must not
 * fail when the rest of the environment is missing (image builds, CI).
 */
export function loadMigrationUrl(): string | undefined {
  readEnvFile();
  return process.env['DIRECT_DATABASE_URL']?.trim() || undefined;
}

/** The operating-system variables a child process needs to start. Neither is a secret. */
export interface HostEnv {
  PATH?: string;
  /** Windows only: many programs fail to start without it. */
  SYSTEMROOT?: string;
}

/**
 * PATH (Windows spells it Path) and SYSTEMROOT, for the import worker. Nothing else from the
 * environment reaches a child process (lib/importProcess.ts, docs/SECURITY.md).
 */
export function readHostEnv(): HostEnv {
  const path = process.env['PATH'] ?? process.env['Path'];
  const systemRoot = process.env['SYSTEMROOT'] ?? process.env['SystemRoot'];
  return {
    ...(path !== undefined && { PATH: path }),
    ...(systemRoot !== undefined && { SYSTEMROOT: systemRoot }),
  };
}

function readEnvFile(): void {
  const file = resolve('.env');
  // Variables that are already set win over the file.
  if (process.env['NODE_ENV'] !== 'production' && existsSync(file)) process.loadEnvFile(file);
}

type Report = (name: string, problem: string) => void;

const GOOGLE = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
const STORAGE = [
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET_UPLOADS',
];

function checkCombinations(env: EnvSource, report: Report): void {
  for (const group of [GOOGLE, STORAGE]) {
    if (!group.some((name) => env[name])) continue;
    for (const name of group) {
      if (!env[name]) report(name, `is missing (set all of ${group.join(', ')}, or none)`);
    }
  }
  if (env['EMAIL_TRANSPORT'] === 'smtp' && !env['SMTP_HOST']) {
    report('SMTP_HOST', 'is missing (needed when EMAIL_TRANSPORT=smtp)');
  }
  if (env['EMAIL_TRANSPORT'] === 'resend' && !env['RESEND_API_KEY']) {
    report('RESEND_API_KEY', 'is missing (needed when EMAIL_TRANSPORT=resend)');
  }
}

function checkProduction(env: EnvSource, report: Report): void {
  for (const name of ['APP_URL', 'APP_ORIGIN', 'S3_ENDPOINT']) {
    if (env[name] && parseUrl(env[name])?.protocol !== 'https:') {
      report(name, 'must start with https:// in production');
    }
  }
  for (const name of ['PROXY_SECRET', ...STORAGE]) {
    if (!env[name]) report(name, 'is missing (required in production)');
  }
  for (const name of ['JWT_SECRET', 'IP_HASH_SECRET', 'EMAIL_FROM']) {
    if (env[name]?.toLowerCase().includes('example')) {
      report(name, 'is still the example value; set a real one in production');
    }
  }
  if (env['JWT_SECRET'] && env['JWT_SECRET'] === env['IP_HASH_SECRET']) {
    report('IP_HASH_SECRET', 'must be different from JWT_SECRET');
  }
  for (const name of ['DATABASE_URL', 'DIRECT_DATABASE_URL']) {
    if (parseUrl(env[name] ?? '')?.password === 'gradify') {
      report(name, 'still uses the local development password');
    }
  }
  if (env['EMAIL_TRANSPORT'] === 'smtp') {
    report('EMAIL_TRANSPORT', 'must be resend in production');
  }
}

function parseUrl(value: string): URL | null {
  return URL.parse(value);
}
