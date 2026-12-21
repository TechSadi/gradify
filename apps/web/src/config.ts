// zod/mini keeps the student pages small; it runs in the browser too.
import * as z from 'zod/mini';

// zod tests whether it may compile code with `new Function` as soon as an object schema is made.
// The production CSP blocks that and reports it as a violation, so it must not try. Set here
// because instrumentation-client.ts loads this file before any page's schemas.
z.config({ jitless: true });

// The only file that reads process.env (enforced by ESLint).

/** Shown publicly: the Contact link in the footer. */
export const CONTACT_EMAIL = 'sadibou.dev@gmail.com';

const MIN_PROXY_SECRET_LENGTH = 32;
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

type EnvSource = Record<string, string | undefined>;

const required = z.string('is missing');
const isWebUrl = (value: string) => /^https?:$/.test(parseUrl(value)?.protocol ?? '');

const origin = required.check(
  z.refine(isWebUrl, { error: 'must be a URL starting with http:// or https://', abort: true }),
  z.refine((value) => parseUrl(value)?.origin === value, {
    error: 'must be an origin only, such as https://example.com, with no path or trailing slash',
    abort: true,
  }),
);
/** Local addresses may use http, so a production build can be tried on this computer. */
const secureOrigin = origin.check(
  z.refine((value) => {
    const url = parseUrl(value);
    return url?.protocol === 'https:' || LOCAL_HOSTS.includes(url?.hostname ?? '');
  }, 'must start with https:// in production'),
);

const publicSchema = (isProduction: boolean) =>
  z.object({
    NEXT_PUBLIC_APP_NAME: required,
    NEXT_PUBLIC_APP_URL: isProduction ? secureOrigin : origin,
    NEXT_PUBLIC_SOCKET_URL: isProduction ? secureOrigin : origin,
    NEXT_PUBLIC_SENTRY_DSN: z.optional(
      z.string().check(z.refine(isWebUrl, 'must be a URL starting with http:// or https://')),
    ),
  });

export interface PublicConfig {
  APP_NAME: string;
  APP_URL: string;
  SOCKET_URL: string;
  SENTRY_DSN: string | undefined;
  IS_PRODUCTION: boolean;
}

export function parseConfig(source: EnvSource): PublicConfig {
  const isProduction = source['NODE_ENV'] === 'production';
  const env = parse(publicSchema(isProduction), source);
  return {
    APP_NAME: env.NEXT_PUBLIC_APP_NAME,
    APP_URL: env.NEXT_PUBLIC_APP_URL,
    SOCKET_URL: env.NEXT_PUBLIC_SOCKET_URL,
    SENTRY_DSN: env.NEXT_PUBLIC_SENTRY_DSN,
    IS_PRODUCTION: isProduction,
  };
}

export function parseApiOrigin(source: EnvSource): string {
  const isProduction = source['NODE_ENV'] === 'production';
  return parse(z.object({ API_ORIGIN: isProduction ? secureOrigin : origin }), source).API_ORIGIN;
}

/** Server only: where /api/* is forwarded. Used by next.config.ts. */
export function readApiOrigin(): string {
  return parseApiOrigin({ NODE_ENV: process.env.NODE_ENV, API_ORIGIN: process.env.API_ORIGIN });
}

const proxySecret = z
  .string('is missing')
  .check(
    z.minLength(MIN_PROXY_SECRET_LENGTH, `must be at least ${MIN_PROXY_SECRET_LENGTH} characters`),
  );

/** Required when a production build forwards to a deployed API, which refuses requests without it. */
export function parseProxySecret(source: EnvSource): string | undefined {
  const local = LOCAL_HOSTS.includes(parseUrl(source['API_ORIGIN'] ?? '')?.hostname ?? '');
  const isRequired = source['NODE_ENV'] === 'production' && !local;
  const schema = z.object({ PROXY_SECRET: isRequired ? proxySecret : z.optional(proxySecret) });
  return parse(schema, source).PROXY_SECRET;
}

/** Server only: middleware.ts adds it to every /api/* request. */
export function readProxySecret(): string | undefined {
  return parseProxySecret({
    NODE_ENV: process.env.NODE_ENV,
    API_ORIGIN: process.env.API_ORIGIN,
    PROXY_SECRET: process.env.PROXY_SECRET,
  });
}

/** Lists every problem by variable name, never a value. */
function parse<T extends z.ZodMiniType>(schema: T, source: EnvSource): z.output<T> {
  // A blank value in a .env file means "not set".
  const env = Object.fromEntries(
    Object.entries(source)
      .map(([name, value]) => [name, value?.trim()])
      .filter(([, value]) => value),
  );
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
  throw new Error(
    `The web app can't start. Fix these environment variables (see .env.example):\n${lines.join('\n')}`,
  );
}

function parseUrl(value: string): URL | null {
  // URL.parse is missing in older phone browsers.
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

// Each name is written out in full because Next.js replaces it with its value at build time.
export const { APP_NAME, APP_URL, SOCKET_URL, SENTRY_DSN, IS_PRODUCTION } = parseConfig({
  NODE_ENV: process.env.NODE_ENV,
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  NEXT_PUBLIC_SOCKET_URL: process.env.NEXT_PUBLIC_SOCKET_URL,
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
});
