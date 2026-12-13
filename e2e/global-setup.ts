import { execFileSync } from 'node:child_process';
import { type APIRequestContext, request } from '@playwright/test';
import { E2E_TEACHER, WEB_URL } from './tests/accounts';
import { countVerificationEmails, verificationCode } from './tests/mailpit';

/**
 * Runs after the web servers start. Empties the local Redis, which holds only rate-limit and
 * lockout counters (CLAUDE.md), so sign-up's 5 per hour doesn't fail repeated runs. It goes
 * through `docker compose`, so it can only ever reach the local container.
 */
export default async function globalSetup() {
  try {
    execFileSync('docker', ['compose', 'exec', '-T', 'redis', 'redis-cli', 'FLUSHDB'], {
      cwd: '..',
      stdio: 'pipe',
    });
  } catch {
    console.warn(
      'Could not empty the local Redis (is `pnpm db:up` running?). Rate limits may fail tests.',
    );
  }

  const api = await request.newContext({ baseURL: WEB_URL });
  const res = await api.post('/api/auth/signup', {
    data: {
      name: E2E_TEACHER.name,
      email: E2E_TEACHER.email,
      password: E2E_TEACHER.password,
      acceptTerms: true,
    },
  });
  // 409: created by an earlier run.
  if (res.status() !== 201 && res.status() !== 409) {
    throw new Error(`Could not create the e2e teacher: ${res.status()} ${await res.text()}`);
  }
  await verifyTeacher(api, res.status() === 201);

  // Compile the routes the auth tests move between, so their first visit isn't a race.
  // The hint cookie gets the teacher routes past middleware.ts (they render a loading state).
  for (const route of [
    '/',
    '/signin',
    '/signup',
    '/verify-email',
    '/dashboard',
    '/sessions',
    '/settings',
  ]) {
    await api.get(route, { headers: { cookie: 'gr_si=1' }, maxRedirects: 0, timeout: 180_000 });
  }
  await api.dispose();
}

/** Teacher pages need a verified email (RequireTeacher), so verify with the code in Mailpit. */
async function verifyTeacher(api: APIRequestContext, justCreated: boolean) {
  const signIn = await api.post('/api/auth/signin', {
    data: { email: E2E_TEACHER.email, password: E2E_TEACHER.password, keepSignedIn: false },
  });
  const { accessToken, user } = (await signIn.json()) as {
    accessToken: string;
    user: { emailVerified: boolean };
  };
  if (user.emailVerified) return;
  const headers = { Authorization: `Bearer ${accessToken}` };

  let count = 1;
  if (!justCreated) {
    // Created before email verification existed, or its code was lost: ask for a new one.
    count = (await countVerificationEmails(api, E2E_TEACHER.email)) + 1;
    const resend = await api.post('/api/auth/verify-email/resend', { headers });
    if (resend.status() !== 204) {
      throw new Error(`Could not resend the e2e teacher's code: ${resend.status()}`);
    }
  }
  const code = await verificationCode(api, E2E_TEACHER.email, count);
  const verify = await api.post('/api/auth/verify-email', { headers, data: { code } });
  if (verify.status() !== 200) {
    throw new Error(`Could not verify the e2e teacher: ${verify.status()} ${await verify.text()}`);
  }
}
