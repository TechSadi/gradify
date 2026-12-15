import type { NextConfig } from 'next';
import {
  IS_PRODUCTION,
  readApiOrigin,
  readProxySecret,
  SENTRY_DSN,
  SOCKET_URL,
} from './src/config';
import { securityHeaders } from './src/lib/securityHeaders';

const apiOrigin = readApiOrigin();
// Used in middleware.ts; read here too, so that a deploy without it fails at build time.
readProxySecret();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Ships TypeScript source, so Next.js compiles it.
  transpilePackages: ['@gradify/shared'],
  // `pnpm lint` at the root covers this app.
  eslint: { ignoreDuringBuilds: true },
  // Makes the API same-origin for the browser, so its cookies are first-party.
  rewrites: () =>
    Promise.resolve([{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }]),
  headers: () =>
    Promise.resolve([
      {
        // Every path but /api/*: the API sends its own headers through the rewrite.
        source: '/((?!api(?:/|$)).*)',
        headers: securityHeaders({
          socketUrl: SOCKET_URL,
          isProduction: IS_PRODUCTION,
          sentryDsn: SENTRY_DSN,
        }),
      },
    ]),
};

export default nextConfig;
