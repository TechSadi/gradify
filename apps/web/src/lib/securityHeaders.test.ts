import { describe, expect, it } from 'vitest';
import { securityHeaders } from './securityHeaders';

const SENTRY_DSN = 'https://public@o1.ingest.us.sentry.io/2';

const headersFor = (isProduction: boolean, sentryDsn?: string) =>
  new Map(
    securityHeaders({ socketUrl: 'https://api.test:8443', isProduction, sentryDsn }).map(
      ({ key, value }) => [key, value],
    ),
  );
const directive = (policy: string | undefined, name: string) =>
  policy
    ?.split('; ')
    .find((part) => part.startsWith(`${name} `))
    ?.split(' ')
    .slice(1);

describe('securityHeaders', () => {
  const headers = headersFor(true);
  const policy = headers.get('Content-Security-Policy');

  it('sends the fixed headers from docs/SECURITY.md', () => {
    expect(headers.get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=(), fullscreen=(self)',
    );
    expect(headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('enforces the policy, with nothing left in report-only mode', () => {
    expect(policy).toBeDefined();
    expect(headers.has('Content-Security-Policy-Report-Only')).toBe(false);
    expect(securityHeaders({ socketUrl: 'https://a.test', isProduction: true })).toHaveLength(7);
  });

  it('enforces the full policy', () => {
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'font-src')).toEqual(["'self'"]);
    expect(directive(policy, 'style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'", 'https://accounts.google.com']);
  });

  it("keeps 'unsafe-inline' scripts until milestone 7 picks a nonce or hashes", () => {
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it('allows the socket over http and ws, and file storage on B2', () => {
    const connect = directive(policy, 'connect-src');
    expect(connect).toContain('https://api.test:8443');
    expect(connect).toContain('wss://api.test:8443');
    expect(connect).toContain('https://*.backblazeb2.com');
    expect(directive(policy, 'img-src')).toContain('https://*.backblazeb2.com');
  });

  it('allows Sentry only when a DSN is set, and only its own host', () => {
    expect(directive(policy, 'connect-src')?.join(' ')).not.toContain('sentry');

    const withSentry = directive(
      headersFor(true, SENTRY_DSN).get('Content-Security-Policy'),
      'connect-src',
    );
    expect(withSentry).toContain('https://o1.ingest.us.sentry.io');
    expect(withSentry?.join(' ')).not.toContain('public@');
  });

  it('allows eval only in development, where Next.js needs it', () => {
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-eval'");
    expect(directive(headersFor(false).get('Content-Security-Policy'), 'script-src')).toContain(
      "'unsafe-eval'",
    );
  });
});
