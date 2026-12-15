import { PROXY_SECRET_HEADER } from '@gradify/shared';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS } from './components/layout/navigation';
import { config, forwardToApi, middleware, redirectFor, TEACHER_SECTIONS } from './middleware';

describe('redirectFor', () => {
  it.each([
    ['/dashboard', '/signin?next=%2Fdashboard'],
    ['/exams', '/signin?next=%2Fexams'],
    ['/exams/abc/edit', '/signin?next=%2Fexams%2Fabc%2Fedit'],
    ['/sessions/s1/live', '/signin?next=%2Fsessions%2Fs1%2Flive'],
    ['/analytics', '/signin?next=%2Fanalytics'],
    ['/settings', '/signin?next=%2Fsettings'],
  ])('sends a signed-out visitor from %s to %s', (path, target) => {
    expect(redirectFor(path, '', false)).toBe(target);
  });

  it('sends a signed-out visitor from the verify screen to sign in, coming back after', () => {
    expect(redirectFor('/verify-email', '', false)).toBe('/signin?next=%2Fverify-email');
  });

  it('keeps the query string in next', () => {
    expect(redirectFor('/sessions', '?tab=past', false)).toBe(
      '/signin?next=%2Fsessions%3Ftab%3Dpast',
    );
  });

  it.each(['/signin', '/signup'])('sends a signed-in teacher from %s to the dashboard', (path) => {
    expect(redirectFor(path, '', true)).toBe('/dashboard');
  });

  it.each([
    ['/', false],
    ['/', true],
    ['/join', false],
    ['/exam/482913', true],
    ['/signin', false],
    ['/verify-email', true],
    ['/dashboard', true],
    ['/examsx', false],
    ['/dashboards', false],
  ])('leaves %s alone (signed in: %s)', (path, signedIn) => {
    expect(redirectFor(path, '', signedIn)).toBeNull();
  });
});

describe('forwardToApi', () => {
  const forwarded = (secret: string | undefined, sent?: string) => {
    const request = new NextRequest('http://localhost:3000/api/health', {
      headers: { accept: 'application/json', ...(sent && { [PROXY_SECRET_HEADER]: sent }) },
    });
    // How Next.js passes changed request headers on; it never sends these to the browser.
    return forwardToApi(request, secret).headers;
  };
  const SENT = `x-middleware-request-${PROXY_SECRET_HEADER}`;

  it('adds the secret that tells the API the request came through the web app', () => {
    expect(forwarded('real').get(SENT)).toBe('real');
    expect(forwarded('real').get('x-middleware-request-accept')).toBe('application/json');
  });

  it('never passes on a value the browser sent', () => {
    expect(forwarded('real', 'guess').get(SENT)).toBe('real');
    expect(forwarded(undefined, 'guess').get(SENT)).toBeNull();
  });

  it('does not answer with the secret', () => {
    expect(forwarded('real').get(PROXY_SECRET_HEADER)).toBeNull();
  });
});

describe('middleware', () => {
  it('redirects using the gr_si cookie only', () => {
    const signedOut = middleware(new NextRequest('http://localhost:3000/dashboard'));
    expect(signedOut.headers.get('location')).toBe(
      'http://localhost:3000/signin?next=%2Fdashboard',
    );

    const signedIn = new NextRequest('http://localhost:3000/signin', {
      headers: { cookie: 'gr_si=1' },
    });
    expect(middleware(signedIn).headers.get('location')).toBe('http://localhost:3000/dashboard');
  });

  it('lets other requests through', () => {
    const res = middleware(new NextRequest('http://localhost:3000/'));
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('guards every section of the teacher navigation', () => {
    expect(TEACHER_SECTIONS).toEqual(NAV_ITEMS.map((item) => item.href));
  });

  it('sends API calls on without a redirect', () => {
    const res = middleware(new NextRequest('http://localhost:3000/api/auth/signin'));
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('only runs on the API, teacher, sign-in and verify routes', () => {
    expect(config.matcher).toEqual([
      '/api/:path*',
      '/dashboard/:path*',
      '/exams/:path*',
      '/sessions/:path*',
      '/analytics/:path*',
      '/settings/:path*',
      '/verify-email',
      '/signin',
      '/signup',
    ]);
  });
});
