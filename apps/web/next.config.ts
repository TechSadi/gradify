import type { NextConfig } from 'next';
import { IS_PRODUCTION, readApiOrigin, SOCKET_URL } from './src/config';
import { securityHeaders } from './src/lib/securityHeaders';

const apiOrigin = readApiOrigin();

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
        source: '/:path*',
        headers: securityHeaders({ socketUrl: SOCKET_URL, isProduction: IS_PRODUCTION }),
      },
    ]),
};

export default nextConfig;
