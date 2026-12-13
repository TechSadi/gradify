import { DEFAULT_NEXT_PATH, SIGNED_IN_COOKIE } from '@gradify/shared';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * Redirects only, from the gr_si hint (docs/ARCHITECTURE.md, Tokens and cookies). The hint
 * grants nothing: RequireTeacher and the API check the real token.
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

export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const hasHint = request.cookies.get(SIGNED_IN_COOKIE)?.value === '1';
  const target = redirectFor(pathname, search, hasHint);
  return target ? NextResponse.redirect(new URL(target, request.url)) : NextResponse.next();
}

// Written out: Next.js reads this at build time. middleware.test.ts keeps it in step.
export const config = {
  matcher: [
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
