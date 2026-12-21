import { expect, type Page } from '@playwright/test';
import { accountButton, E2E_TEACHER, FROM_WEB, uniqueEmail } from './accounts';
import { resetSignInLimit, resetSignUpLimit } from './limits';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { verificationCode } from './mailpit';
import { test } from './test';

// Steps 1.3, 1.4 and 1.6: sign up, verify the email, sign in (also with Google), stay signed
// in, sign out.

/** The submit button turns on once React has hydrated; typing before that can be lost. */
async function openForm(
  page: Page,
  path: string,
  submit: 'Create account' | 'Sign in' | 'Verify email',
) {
  if (path) await page.goto(path);
  await expect(page.getByRole('button', { name: submit })).toBeEnabled();
}

const wrongPasswordAlert = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'The email or password is incorrect.' });

/** Signs up through the form; the browser ends on /verify-email. */
async function signUp(page: Page, name: string, email: string) {
  resetSignUpLimit();
  await openForm(page, '/signup', 'Create account');
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Work or school email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('a long passphrase for e2e');
  await expect(page.getByText(/^(Good|Strong|Very strong)\./)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/verify-email');
  await openForm(page, '', 'Verify email');
}

/** Types the code into the six boxes: each digit moves focus to the next box. */
async function enterCode(page: Page, code: string) {
  await page.getByRole('textbox', { name: 'Digit 1 of 6' }).click();
  await page.keyboard.type(code);
}

test('sign up, verify the email, stay signed in after a reload, then sign out', async ({
  page,
}) => {
  // Several page loads, each compiled on first visit by the dev server.
  test.slow();
  const name = 'Awa Diop';
  const email = uniqueEmail('signup');
  await signUp(page, name, email);
  await expect(page.getByText(`We sent a 6-digit code to ${email}.`)).toBeVisible();

  // Unverified, the teacher pages send the teacher back here.
  await page.goto('/dashboard');
  await expect(page).toHaveURL('/verify-email');
  await openForm(page, '', 'Verify email');

  // The code arrives in Mailpit.
  await enterCode(page, await verificationCode(page.request, email));
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page.getByRole('heading', { name: "You're verified" })).toBeVisible();
  await page.getByRole('link', { name: 'Go to dashboard' }).click();
  await expect(page).toHaveURL('/dashboard');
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
  resetSignInLimit();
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
  resetSignInLimit();
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(wrongPasswordAlert(page)).toBeVisible();
  await expect(page).toHaveURL('/signin');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  await expectNoSidewaysScroll(page);
});

test('a wrong code shows an error and keeps the teacher on the verify screen', async ({
  page,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'one browser is enough');
  test.slow();
  const email = uniqueEmail('verify');
  await signUp(page, 'Moussa Sow', email);
  const code = await verificationCode(page.request, email);
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');

  await enterCode(page, wrong);
  await page.getByRole('button', { name: 'Verify email' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'That code isn’t right.' })).toBeVisible();
  await expect(page.getByText(/^Resend code in \d:\d\d$/)).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await test.step(`enter code, ${colorScheme}`, () => expectNoSidewaysScroll(page));
  }

  await enterCode(page, code);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page.getByRole('heading', { name: "You're verified" })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await test.step(`verified, ${colorScheme}`, () => expectNoSidewaysScroll(page));
  }
  await page.getByRole('link', { name: 'Create my first exam' }).click();
  await expect(page).toHaveURL('/exams/new');
});

test('an unverified teacher who signs in lands on the verify screen', async ({
  page,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'one browser is enough');
  test.slow();
  const email = uniqueEmail('unverified');
  const password = 'a long passphrase for e2e';
  resetSignUpLimit();
  const signUp = await page.request.post('/api/auth/signup', {
    headers: FROM_WEB,
    data: { name: 'Fatou Ba', email, password, acceptTerms: true },
  });
  expect(signUp.status(), await signUp.text()).toBe(201);

  // Signed out, from each way a teacher reaches the sign-in page.
  for (const start of ['/signin', '/dashboard', '/verify-email']) {
    await test.step(`from ${start}`, async () => {
      await page.context().clearCookies();
      await page.goto(start);
      await expect(page).toHaveURL(/^[^?]*\/signin(\?|$)/);
      await openForm(page, '', 'Sign in');
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      resetSignInLimit();
      await page.getByRole('button', { name: 'Sign in' }).click();

      await expect(page).toHaveURL('/verify-email');
      await expect(page.getByText(`We sent a 6-digit code to ${email}.`)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Verify email' })).toBeEnabled();
      await expectNoSidewaysScroll(page);
    });
  }

  // In the same tab, with no page load: "Change it", then back to sign in from sign-up.
  await test.step('after "Change it", in the same tab', async () => {
    await page.getByRole('button', { name: 'Change it' }).click();
    await expect(page).toHaveURL('/signup');
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL('/signin');
    await openForm(page, '', 'Sign in');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    resetSignInLimit();
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL('/verify-email');
    await expect(page.getByText(`We sent a 6-digit code to ${email}.`)).toBeVisible();
  });
});

test('the verify screen needs a signed-in teacher', async ({ page }) => {
  await page.goto('/verify-email');
  await expect(page).toHaveURL('/signin?next=%2Fverify-email');
});

test('the sign-up errors fit a phone', async ({ page }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'phone layout');
  await openForm(page, '/signup', 'Create account');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByText('Enter your full name.')).toBeVisible();
  await expect(page.getByText('Accept the terms to continue.')).toBeVisible();
  await expectNoSidewaysScroll(page);
});

// Step 1.6. Real Google can't be driven here: the API tests mock it (googleAuth.int-spec.ts).
test('the Google buttons start the Google sign-in', async ({ page }) => {
  await openForm(page, '/signin?next=%2Fexams', 'Sign in');
  const google = page.getByRole('link', { name: 'Continue with Google' });
  await expect(google).toHaveAttribute('href', '/api/auth/google/start?next=%2Fexams');
  await page.getByLabel('Keep me signed in on this device').check();
  await expect(google).toHaveAttribute('href', '/api/auth/google/start?next=%2Fexams&keep=1');

  await openForm(page, '/signup', 'Create account');
  await expect(page.getByRole('link', { name: 'Sign up with Google' })).toHaveAttribute(
    'href',
    '/api/auth/google/start',
  );

  // To Google when the API has a Google client, else straight back with the error.
  const start = await page.request.get('/api/auth/google/start', { maxRedirects: 0 });
  expect(start.status()).toBe(302);
  expect(start.headers()['location']).toMatch(
    /^(https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?|\/signin\?error=google$)/,
  );
});

test('a failed Google sign-in is explained and fits a phone', async ({ page }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'phone layout');
  await openForm(page, '/signin?error=google', 'Sign in');
  await expect(
    page.getByRole('alert').filter({
      hasText: 'We couldn’t sign you in with Google. Try again or use your email and password.',
    }),
  ).toBeVisible();
  const google = page.getByRole('link', { name: 'Continue with Google' });
  expect((await google.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expectNoSidewaysScroll(page);
});
