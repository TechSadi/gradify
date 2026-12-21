import { expect, type Page } from '@playwright/test';
import { accountButton, FROM_WEB, uniqueEmail } from './accounts';
import { resetSignInLimit, resetSignUpLimit } from './limits';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { resetLink, verificationCode } from './mailpit';
import { test } from './test';

// Step 1.5: forgot password → email → set a new password → every other session ends.

const OLD_PASSWORD = 'a long passphrase for e2e';
const NEW_PASSWORD = 'a brand new passphrase for e2e';
const NAME = 'Fatou Sarr';

/** The submit button turns on once React has hydrated; typing before that can be lost. */
async function ready(page: Page, submit: string) {
  await expect(page.getByRole('button', { name: submit })).toBeEnabled();
}

async function setNewPassword(page: Page, password: string) {
  await ready(page, 'Update password');
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm new password').fill(password);
  await page.getByRole('button', { name: 'Update password' }).click();
}

test('reset a forgotten password through the emailed link', async ({
  page,
  browser,
  request,
}, testInfo) => {
  // The full flow runs once, on desktop; the phone test checks the layout.
  test.skip(isPhoneProject(testInfo), 'runs on desktop; the phone test below checks layout');
  test.slow();
  const email = uniqueEmail('reset');
  resetSignUpLimit();
  // Its own request context, so this browser stays signed out.
  const signUp = await request.post('/api/auth/signup', {
    headers: FROM_WEB,
    data: { name: NAME, email, password: OLD_PASSWORD, acceptTerms: true },
  });
  expect(signUp.status(), await signUp.text()).toBe(201);
  // Verified, so both devices can open the dashboard.
  const { accessToken } = (await signUp.json()) as { accessToken: string };
  const verify = await request.post('/api/auth/verify-email', {
    headers: { ...FROM_WEB, Authorization: `Bearer ${accessToken}` },
    data: { code: await verificationCode(request, email) },
  });
  expect(verify.status(), await verify.text()).toBe(200);

  // A second device, signed in with the old password.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  resetSignInLimit();
  const otherSignIn = await otherPage.request.post('/api/auth/signin', {
    headers: FROM_WEB,
    data: { email, password: OLD_PASSWORD, keepSignedIn: true },
  });
  expect(otherSignIn.status()).toBe(200);
  await otherPage.goto('/dashboard');
  await expect(accountButton(otherPage, NAME)).toBeVisible();

  // Forgot → Check your inbox.
  await page.goto('/signin');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL('/forgot-password');
  await ready(page, 'Send reset link');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  await expect(page.getByText(`We sent a reset link to ${email}.`)).toBeVisible();

  // The link arrives in Mailpit; the token leaves the address bar once read.
  const link = await resetLink(page.request, email);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  await setNewPassword(page, NEW_PASSWORD);
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();

  // Sign in with the new password.
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page).toHaveURL('/signin');
  await ready(page, 'Sign in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
  resetSignInLimit();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/dashboard');
  await expect(accountButton(page, NAME)).toBeVisible();

  // The other device was signed out by the reset.
  await otherPage.reload();
  await expect(otherPage).toHaveURL('/signin?next=%2Fdashboard');
  await other.close();

  // The link works only once.
  await page.goto(link);
  await setNewPassword(page, 'yet another passphrase for e2e');
  await expect(
    page.getByRole('alert').filter({ hasText: 'This reset link has expired or was already used.' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request a new link' })).toBeVisible();
});

test('every password state fits a phone', async ({ page }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'checks the 390 px phone layout');
  test.slow();

  await page.goto('/forgot-password');
  await ready(page, 'Send reset link');
  await expectNoSidewaysScroll(page);
  // No account needed: the answer is the same for any email.
  await page.getByLabel('Email').fill(uniqueEmail('phone.reset.with.a.long.address'));
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto(`/reset-password#token=${'x'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  // The layout of Done, without a real token.
  await page.route('**/api/auth/password/reset', (route) => route.fulfill({ status: 204 }));
  await setNewPassword(page, NEW_PASSWORD);
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto('/reset-password');
  await expect(page.getByRole('link', { name: 'Request a new link' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});
