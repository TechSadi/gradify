import { describe, expect, it } from 'vitest';
import nextConfig from './next.config';

describe('next.config', () => {
  it('forwards /api/* to the API, keeping the path', async () => {
    expect(await nextConfig.rewrites?.()).toEqual([
      { source: '/api/:path*', destination: 'http://localhost:4000/api/:path*' },
    ]);
  });

  it('sends the security headers on every page, leaving /api/* to the API', async () => {
    const rules = await nextConfig.headers?.();
    expect(rules).toHaveLength(1);
    expect(rules?.[0]?.headers.map(({ key }) => key)).toContain('Content-Security-Policy');

    // The source is a path-to-regexp pattern that is also a valid JavaScript pattern.
    const matches = (path: string) => new RegExp(`^${rules?.[0]?.source ?? ''}$`).test(path);
    for (const path of ['/', '/signin', '/dashboard', '/exams/1/edit', '/apiary', '/j/123456']) {
      expect(matches(path), path).toBe(true);
    }
    for (const path of ['/api', '/api/health', '/api/auth/signin']) {
      expect(matches(path), path).toBe(false);
    }
  });

  it('does not announce the framework', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
