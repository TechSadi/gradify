import { describe, expect, it } from 'vitest';
import nextConfig from './next.config';

describe('next.config', () => {
  it('forwards /api/* to the API, keeping the path', async () => {
    expect(await nextConfig.rewrites?.()).toEqual([
      { source: '/api/:path*', destination: 'http://localhost:4000/api/:path*' },
    ]);
  });

  it('sends the security headers on every path', async () => {
    const rules = await nextConfig.headers?.();
    expect(rules).toHaveLength(1);
    expect(rules?.[0]?.source).toBe('/:path*');
    expect(rules?.[0]?.headers.map(({ key }) => key)).toContain('Content-Security-Policy');
  });

  it('does not announce the framework', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
