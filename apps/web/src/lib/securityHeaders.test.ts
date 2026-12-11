import { describe, expect, it } from 'vitest';
import { securityHeaders } from './securityHeaders';

const headersFor = (isProduction: boolean) =>
  new Map(
    securityHeaders({ socketUrl: 'https://api.test:8443', isProduction }).map(({ key, value }) => [
      key,
      value,
    ]),
  );
const directive = (policy: string | undefined, name: string) =>
  policy
    ?.split('; ')
    .find((part) => part.startsWith(`${name} `))
    ?.split(' ')
    .slice(1);

describe('securityHeaders', () => {
  const headers = headersFor(true);
  const policy = headers.get('Content-Security-Policy-Report-Only');

  it('sends the fixed headers from docs/SECURITY.md', () => {
    expect(headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=(), fullscreen=(self)',
    );
  });

  it('enforces the framing ban, which report-only mode ignores', () => {
    expect(headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
  });

  it('reports on the full policy', () => {
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'font-src')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'", 'https://accounts.google.com']);
  });

  it('allows the socket over http and ws, and file storage on B2', () => {
    const connect = directive(policy, 'connect-src');
    expect(connect).toContain('https://api.test:8443');
    expect(connect).toContain('wss://api.test:8443');
    expect(connect).toContain('https://*.backblazeb2.com');
    expect(directive(policy, 'img-src')).toContain('https://*.backblazeb2.com');
  });

  it('allows eval only in development, where Next.js needs it', () => {
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-eval'");
    expect(
      directive(headersFor(false).get('Content-Security-Policy-Report-Only'), 'script-src'),
    ).toContain("'unsafe-eval'");
  });
});
