import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export const WEB_URL = 'http://localhost:3000';

/** Created by global-setup.ts; shared by tests that only need someone signed in. */
export const E2E_TEACHER = {
  name: 'Mariama E2E',
  email: 'e2e.teacher@example.com',
  password: 'e2e teacher passphrase 2026',
};

/** A fresh address per test, so sign-up never collides with an earlier run. */
export const uniqueEmail = (label: string) =>
  `e2e.${label}.${randomUUID().slice(0, 8)}@example.com`;

/**
 * Signs in through the API: page.request shares the page's cookies, so the next page load
 * refreshes from the new cookie. One sign-in per test: the refresh token rotates, so two
 * browser contexts can't share one.
 */
export async function signIn(page: Page, account = E2E_TEACHER) {
  const res = await page.request.post('/api/auth/signin', {
    data: { email: account.email, password: account.password, keepSignedIn: false },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** The account menu button: in the top bar on phones, in the sidebar from 768 px. */
export const accountButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Account menu, ${name}` });
