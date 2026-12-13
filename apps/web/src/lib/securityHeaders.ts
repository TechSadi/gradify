// docs/SECURITY.md, "Transport, headers and browser hardening".

const HSTS_MAX_AGE_SEC = 63_072_000;
const FILE_STORAGE = 'https://*.backblazeb2.com';

interface Options {
  socketUrl: string;
  isProduction: boolean;
  /** Error reports go straight to this DSN's host; nothing is allowed when it is unset. */
  sentryDsn?: string | undefined;
}

export interface Header {
  key: string;
  value: string;
}

export function securityHeaders(options: Options): Header[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(options) },
    {
      key: 'Strict-Transport-Security',
      value: `max-age=${HSTS_MAX_AGE_SEC}; includeSubDomains`,
    },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    // frame-ancestors does the same in current browsers; this covers older ones.
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: 'camera=(), microphone=(), geolocation=(), fullscreen=(self)',
    },
    // Google sign-in is a full-page redirect, not a popup, so this costs nothing.
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ];
}

function contentSecurityPolicy({ socketUrl, isProduction, sentryDsn }: Options): string {
  const policy: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Next.js and next-themes add inline scripts. Milestone 7 replaces 'unsafe-inline' with a
    // nonce or hashes (docs/SECURITY.md).
    'script-src': ["'self'", "'unsafe-inline'", ...(isProduction ? [] : ["'unsafe-eval'"])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', FILE_STORAGE],
    'font-src': ["'self'"],
    'connect-src': [
      "'self'",
      socketUrl,
      socketUrl.replace(/^http/, 'ws'),
      FILE_STORAGE,
      ...(sentryDsn ? [new URL(sentryDsn).origin] : []),
    ],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'", 'https://accounts.google.com'],
    'frame-ancestors': ["'none'"],
  };
  return Object.entries(policy)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}
