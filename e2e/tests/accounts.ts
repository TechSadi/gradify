import { randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { resetSignInLimit, resetSignUpLimit } from './limits';
import { verificationCode } from './mailpit';

export const WEB_URL = 'http://localhost:3000';

/**
 * The API refuses a POST, PUT, PATCH or DELETE whose Origin isn't the web app
 * (docs/SECURITY.md). Browsers send it themselves; API calls made from tests must add it.
 */
export const FROM_WEB = { Origin: WEB_URL };

/** Created by global-setup.ts; shared by tests that only need someone signed in. */
export const E2E_TEACHER = {
  name: 'Mariama E2E',
  email: 'e2e.teacher@example.com',
  password: 'e2e teacher passphrase 2026',
};

/** A fresh address per test, so sign-up never collides with an earlier run. */
export const uniqueEmail = (label: string) =>
  `e2e.${label}.${randomUUID().slice(0, 8)}@example.com`;

/** A verified teacher for one test, made through the API, so it starts without any exams. */
export async function createTeacher(request: APIRequestContext, name: string) {
  const email = uniqueEmail('teacher');
  const password = 'a long passphrase for e2e';
  resetSignUpLimit();
  const signUp = await request.post('/api/auth/signup', {
    headers: FROM_WEB,
    data: { name, email, password, acceptTerms: true },
  });
  expect(signUp.status(), await signUp.text()).toBe(201);
  const { accessToken } = (await signUp.json()) as { accessToken: string };
  const verify = await request.post('/api/auth/verify-email', {
    headers: { ...FROM_WEB, Authorization: `Bearer ${accessToken}` },
    data: { code: await verificationCode(request, email) },
  });
  expect(verify.status(), await verify.text()).toBe(200);
  return { name, email, password };
}

/**
 * Signs in through the API: page.request shares the page's cookies, so the next page load
 * refreshes from the new cookie. One sign-in per test: the refresh token rotates, so two
 * browser contexts can't share one.
 */
export async function signIn(page: Page, account = E2E_TEACHER) {
  resetSignInLimit();
  const res = await page.request.post('/api/auth/signin', {
    headers: FROM_WEB,
    data: { email: account.email, password: account.password, keepSignedIn: false },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** The account menu button: in the top bar on phones, in the sidebar from 768 px. */
export const accountButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Account menu, ${name}` });
