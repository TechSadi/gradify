import { type APIRequestContext, request } from '@playwright/test';
import { E2E_TEACHER, FROM_WEB, WEB_URL } from './tests/accounts';
import { apiUsesLocalRedis, flushRedis } from './tests/limits';
import { countVerificationEmails, verificationCode } from './tests/mailpit';

/**
 * Runs after the web servers start. Empties the local Redis, which holds only rate-limit and
 * lockout counters (CLAUDE.md), then makes sure the shared e2e teacher exists and is verified.
 */
export default async function globalSetup() {
  flushRedis();

  const api = await request.newContext({ baseURL: WEB_URL, extraHTTPHeaders: FROM_WEB });
  const session = await signInOrSignUp(api);

  // Tests that sign up reset the sign-up limit in this Redis (tests/limits.ts). The sign-in
  // above left its counter here, unless the API counts in memory instead.
  if (!apiUsesLocalRedis()) {
    throw new Error(
      'The API is not counting rate limits in the local Redis: set REDIS_URL in apps/api/.env ' +
        '(see .env.example), or the sign-up tests will be refused after 5 sign-ups an hour.',
    );
  }

  if (!session.emailVerified) {
    // Mailpit refuses API calls that carry a foreign Origin (403), so it gets its own context
    // without the FROM_WEB header.
    const mailpit = await request.newContext();
    await verifyTeacher(api, mailpit, session);
    await mailpit.dispose();
  }

  // With the dev server (E2E_WEB=dev, or `pnpm dev` already running), compile the routes the
  // tests move between, so their first visit isn't a race: on a busy machine a first compile can
  // take most of a minute. Against the production build these are quick page loads.
  // The hint cookie gets the teacher routes past middleware.ts (they render a loading state).
  for (const route of [
    '/',
    '/signin',
    '/signup',
    '/verify-email',
    '/forgot-password',
    '/reset-password',
    '/dashboard',
    '/exams',
    '/exams/new',
    '/exams/sample/edit',
    '/exams/sample/preview',
    '/exams/sample/publish',
    '/sessions',
    '/sessions/sample/live',
    '/settings',
    '/join',
    '/j/000000',
    '/exam/000000',
    '/exam/000000/lobby',
    '/exam/000000/done',
  ]) {
    await api.get(route, { headers: { cookie: 'gr_si=1' }, maxRedirects: 0, timeout: 180_000 });
  }
  await api.dispose();
}

interface Session {
  accessToken: string;
  emailVerified: boolean;
  /** Created by this run, so exactly one verification email is waiting. */
  justCreated: boolean;
}

/** Signs up only when the teacher doesn't exist yet: every sign-up counts against 5 an hour. */
async function signInOrSignUp(api: APIRequestContext): Promise<Session> {
  const signIn = await api.post('/api/auth/signin', {
    data: { email: E2E_TEACHER.email, password: E2E_TEACHER.password, keepSignedIn: false },
  });
  if (signIn.status() === 200) return { ...(await sessionOf(signIn)), justCreated: false };
  if (signIn.status() !== 401) {
    throw new Error(`Could not sign in the e2e teacher: ${signIn.status()} ${await signIn.text()}`);
  }

  const signUp = await api.post('/api/auth/signup', {
    data: {
      name: E2E_TEACHER.name,
      email: E2E_TEACHER.email,
      password: E2E_TEACHER.password,
      acceptTerms: true,
    },
  });
  if (signUp.status() !== 201) {
    throw new Error(`Could not create the e2e teacher: ${signUp.status()} ${await signUp.text()}`);
  }
  return { ...(await sessionOf(signUp)), justCreated: true };
}

async function sessionOf(res: { json(): Promise<unknown> }) {
  const { accessToken, user } = (await res.json()) as {
    accessToken: string;
    user: { emailVerified: boolean };
  };
  return { accessToken, emailVerified: user.emailVerified };
}

/** Teacher pages need a verified email (RequireTeacher), so verify with the code in Mailpit. */
async function verifyTeacher(api: APIRequestContext, mailpit: APIRequestContext, session: Session) {
  const headers = { Authorization: `Bearer ${session.accessToken}` };

  let count = 1;
  if (!session.justCreated) {
    // Created before email verification existed, or its code was lost: ask for a new one.
    count = (await countVerificationEmails(mailpit, E2E_TEACHER.email)) + 1;
    const resend = await api.post('/api/auth/verify-email/resend', { headers });
    if (resend.status() !== 204) {
      throw new Error(`Could not resend the e2e teacher's code: ${resend.status()}`);
    }
  }
  const code = await verificationCode(mailpit, E2E_TEACHER.email, count);
  const verify = await api.post('/api/auth/verify-email', { headers, data: { code } });
  if (verify.status() !== 200) {
    throw new Error(`Could not verify the e2e teacher: ${verify.status()} ${await verify.text()}`);
  }
}
