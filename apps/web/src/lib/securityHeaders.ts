// docs/SECURITY.md, "Transport, headers and browser hardening".

const HSTS_MAX_AGE_SEC = 63_072_000;
const FILE_STORAGE = 'https://*.backblazeb2.com';

interface Options {
  socketUrl: string;
  isProduction: boolean;
}

export interface Header {
  key: string;
  value: string;
}

export function securityHeaders(options: Options): Header[] {
  return [
    // Browsers ignore frame-ancestors in a report-only policy, so it is enforced on its own.
    { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    { key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicy(options) },
    {
      key: 'Strict-Transport-Security',
      value: `max-age=${HSTS_MAX_AGE_SEC}; includeSubDomains`,
    },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), fullscreen=(self)',
    },
  ];
}

function contentSecurityPolicy({ socketUrl, isProduction }: Options): string {
  const policy: Record<string, string[]> = {
    'default-src': ["'self'"],
    // 'unsafe-inline' must become a nonce or hashes before this policy is enforced.
    'script-src': ["'self'", "'unsafe-inline'", ...(isProduction ? [] : ["'unsafe-eval'"])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', FILE_STORAGE],
    'font-src': ["'self'"],
    'connect-src': [
      "'self'",
      socketUrl,
      socketUrl.replace(/^http/, 'ws'),
      FILE_STORAGE,
      'https://*.ingest.sentry.io',
    ],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", 'https://accounts.google.com'],
  };
  return Object.entries(policy)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}
