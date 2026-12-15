import { DEFAULT_NEXT_PATH, PROXY_SECRET_HEADER, SIGNED_IN_COOKIE } from '@gradify/shared';
import { type NextRequest, NextResponse } from 'next/server';
import { readProxySecret } from './config';

/**
 * Pages: redirects from the gr_si hint (docs/ARCHITECTURE.md, Tokens and cookies). The hint
 * grants nothing: RequireTeacher and the API check the real token.
 * /api/*: adds the proxy secret; next.config.ts then forwards the request to the API.
 */

/** Teacher sections; everything under them needs a signed-in teacher. */
export const TEACHER_SECTIONS = ['/dashboard', '/exams', '/sessions', '/analytics', '/settings'];
const SIGNED_OUT_ONLY = ['/signin', '/signup'];
/** Needs a signed-in teacher, verified or not. */
const VERIFY_EMAIL = '/verify-email';

const isInSection = (pathname: string, section: string) =>
  pathname === section || pathname.startsWith(`${section}/`);

export function redirectFor(pathname: string, search: string, hasHint: boolean): string | null {
  const needsSignIn =
    pathname === VERIFY_EMAIL || TEACHER_SECTIONS.some((section) => isInSection(pathname, section));
  if (!hasHint && needsSignIn) {
    return `/signin?next=${encodeURIComponent(pathname + search)}`;
  }
  if (hasHint && SIGNED_OUT_ONLY.includes(pathname)) return DEFAULT_NEXT_PATH;
  return null;
}

/** Replaces whatever the browser sent in that header: only this server may set it. */
export function forwardToApi(request: NextRequest, secret: string | undefined): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete(PROXY_SECRET_HEADER);
  if (secret) headers.set(PROXY_SECRET_HEADER, secret);
  return NextResponse.next({ request: { headers } });
}

export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (isInSection(pathname, '/api')) return forwardToApi(request, readProxySecret());
  const hasHint = request.cookies.get(SIGNED_IN_COOKIE)?.value === '1';
  const target = redirectFor(pathname, search, hasHint);
  return target ? NextResponse.redirect(new URL(target, request.url)) : NextResponse.next();
}

// Written out: Next.js reads this at build time. middleware.test.ts keeps it in step.
export const config = {
  matcher: [
    '/api/:path*',
    '/dashboard/:path*',
    '/exams/:path*',
    '/sessions/:path*',
    '/analytics/:path*',
    '/settings/:path*',
    '/verify-email',
    '/signin',
    '/signup',
  ],
};
