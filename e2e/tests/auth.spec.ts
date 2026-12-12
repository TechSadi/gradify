import { expect, type Page, test } from '@playwright/test';
import { accountButton, E2E_TEACHER, uniqueEmail } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';

// Step 1.3: sign up, sign in, stay signed in across a reload, sign out.

/** The submit button turns on once React has hydrated; typing before that can be lost. */
async function openForm(page: Page, path: string, submit: 'Create account' | 'Sign in') {
  if (path) await page.goto(path);
  await expect(page.getByRole('button', { name: submit })).toBeEnabled();
}

const wrongPasswordAlert = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'The email or password is incorrect.' });

test('sign up, stay signed in after a reload, then sign out', async ({ page }) => {
  // Five page loads, each compiled on first visit by the dev server.
  test.slow();
  const name = 'Awa Diop';
  await openForm(page, '/signup', 'Create account');
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Work or school email').fill(uniqueEmail('signup'));
  await page.getByLabel('Password', { exact: true }).fill('a long passphrase for e2e');
  await expect(page.getByText(/^(Good|Strong|Very strong)\./)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();

  // Verification itself is step 1.4.
  await expect(page).toHaveURL('/verify-email');

  await page.goto('/dashboard');
  await expect(accountButton(page, name)).toBeVisible();

  // The access token lives in memory only: a reload signs in again from the refresh cookie.
  await page.reload();
  await expect(accountButton(page, name)).toBeVisible();

  await accountButton(page, name).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/signin');

  await page.goto('/dashboard');
  await expect(page).toHaveURL('/signin?next=%2Fdashboard');
});

test('sign in returns to the page that asked for it', async ({ page }) => {
  test.slow();
  await page.goto('/sessions');
  await expect(page).toHaveURL('/signin?next=%2Fsessions');
  await openForm(page, '', 'Sign in');

  await page.getByLabel('Email').fill(E2E_TEACHER.email);
  await page.getByLabel('Password', { exact: true }).fill(E2E_TEACHER.password);
  await page.getByLabel('Keep me signed in on this device').check();
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL('/sessions');
  await expect(accountButton(page, E2E_TEACHER.name)).toBeVisible();

  // Signed in, the sign-in page sends the teacher on to the dashboard.
  await page.goto('/signin');
  await expect(page).toHaveURL('/dashboard');
});

test('a wrong password shows an error and stays on sign in', async ({ page }) => {
  await openForm(page, '/signin', 'Sign in');
  await page.getByLabel('Email').fill(E2E_TEACHER.email);
  await page.getByLabel('Password', { exact: true }).fill('not the right password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(wrongPasswordAlert(page)).toBeVisible();
  await expect(page).toHaveURL('/signin');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  await expectNoSidewaysScroll(page);
});

test('the sign-up errors fit a phone', async ({ page }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'phone layout');
  await openForm(page, '/signup', 'Create account');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByText('Enter your full name.')).toBeVisible();
  await expect(page.getByText('Accept the terms to continue.')).toBeVisible();
  await expectNoSidewaysScroll(page);
});
