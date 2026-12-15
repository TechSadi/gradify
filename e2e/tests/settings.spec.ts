import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { accountButton, FROM_WEB, signIn, uniqueEmail } from './accounts';
import { resetSignInLimit, resetSignUpLimit } from './limits';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { verificationCode } from './mailpit';

// Step 1.7: the dashboard and Settings > Profile and sign-in.

const PASSWORD = 'a long passphrase for e2e';
const NEW_PASSWORD = 'a brand new passphrase for e2e';

/** A verified teacher of its own, made through the API: this test changes and deletes it. */
async function createTeacher(request: APIRequestContext, name: string) {
  const email = uniqueEmail('settings');
  resetSignUpLimit();
  const signUp = await request.post('/api/auth/signup', {
    headers: FROM_WEB,
    data: { name, email, password: PASSWORD, acceptTerms: true },
  });
  expect(signUp.status(), await signUp.text()).toBe(201);
  const { accessToken } = (await signUp.json()) as { accessToken: string };
  const verify = await request.post('/api/auth/verify-email', {
    headers: { ...FROM_WEB, Authorization: `Bearer ${accessToken}` },
    data: { code: await verificationCode(request, email) },
  });
  expect(verify.status(), await verify.text()).toBe(200);
  return { name, email, password: PASSWORD };
}

/** The Save button turns on once something changed; React must have hydrated first. */
async function openSettings(page: Page, query = '') {
  await page.goto(`/settings${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Account settings' })).toBeVisible();
}

test('the dashboard greets the teacher and has no exams yet', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard');

  await expect(
    page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Mariama$/ }),
  ).toBeVisible();
  const stats = page.getByRole('list', { name: 'Overview' }).getByRole('listitem');
  await expect(stats).toHaveText([
    /Published exams\s*0/,
    /Students active now\s*0/,
    /Attempts this month\s*0\s*of 1,000/,
    /Average score\s*0%/,
  ]);
  await expect(page.getByRole('heading', { name: 'No exams yet' })).toBeVisible();
  await page.getByRole('tab', { name: 'Drafts' }).click();
  await expect(page.getByRole('heading', { name: 'No exams yet' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('Settings fits a phone: tabs, rows and dialogs', async ({ page }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'the 390 px phone project');
  await signIn(page);
  await openSettings(page);

  await expect(page.getByRole('tab', { name: 'Profile and sign-in' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('Email')).not.toBeEditable();
  await expectNoSidewaysScroll(page);

  await page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Delete account' })).toBeDisabled();
  await expectNoSidewaysScroll(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('tab', { name: 'Plan and usage' }).click();
  await expect(page).toHaveURL('/settings?tab=plan');
  await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.getByRole('tab', { name: 'Notifications' }).click();
  await expect(page).toHaveURL('/settings?tab=notifications');
  await expect(page.getByRole('switch', { name: 'Usage limits' })).toBeDisabled();
  await expectNoSidewaysScroll(page);
});

test('edit the profile, pick a theme, change the password, then delete the account', async ({
  page,
  browser,
  request,
}, testInfo) => {
  // The full flow runs once, on desktop; the phone test checks layout.
  test.skip(isPhoneProject(testInfo), 'runs on desktop; the phone test above checks layout');
  test.slow();
  const teacher = await createTeacher(request, 'Khady Ba');
  await signIn(page, teacher);

  // Profile: saved, and still there after a reload.
  await openSettings(page);
  await page.getByLabel('Display title').fill('Lecturer');
  await page.getByLabel('School or university').fill('Université Cheikh Anta Diop');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('School or university')).toHaveValue('Université Cheikh Anta Diop');
  await expect(page.getByRole('complementary', { name: 'Sidebar' })).toContainText('Lecturer');

  // Appearance: applied at once, and saved on the account for the next sign-in elsewhere.
  const saved = page.waitForResponse(
    (res) => res.url().endsWith('/api/users/me') && res.request().method() === 'PATCH',
  );
  await page.getByRole('radiogroup', { name: 'Appearance' }).getByText('Dark').click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect((await saved).status()).toBe(200);
  const other = await browser.newContext({ colorScheme: 'light' });
  const otherPage = await other.newPage();
  await signIn(otherPage, teacher);
  await otherPage.goto('/dashboard');
  await expect(accountButton(otherPage, teacher.name)).toBeVisible();
  await expect(otherPage.locator('html')).toHaveClass(/\bdark\b/);

  // Change password: this browser stays signed in, the other one is signed out.
  await page.reload();
  await page.getByRole('button', { name: 'Change password' }).click();
  const change = page.getByRole('dialog', { name: 'Change password' });
  await change.getByLabel('Current password').fill(PASSWORD);
  await change.getByLabel('New password').fill(NEW_PASSWORD);
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Password changed.', { exact: false })).toBeVisible();
  await expect(page.getByText('Last changed today')).toBeVisible();
  await otherPage.reload();
  await expect(otherPage).toHaveURL('/signin?next=%2Fdashboard');
  await other.close();

  // Delete: the email must match, then the teacher lands on the homepage, signed out.
  await page.getByRole('button', { name: 'Delete account' }).click();
  const remove = page.getByRole('dialog', { name: 'Delete your account?' });
  const confirm = remove.getByRole('button', { name: 'Delete account' });
  await remove.getByLabel('Type your email to confirm').fill('someone@example.com');
  await remove.getByLabel('Password').fill(NEW_PASSWORD);
  await expect(confirm).toBeDisabled();
  await remove.getByLabel('Type your email to confirm').fill(teacher.email);
  await confirm.click();
  await expect(page).toHaveURL('/');
  await expect(page.getByText('Your account was deleted.')).toBeVisible();

  resetSignInLimit();
  const again = await request.post('/api/auth/signin', {
    headers: FROM_WEB,
    data: { email: teacher.email, password: NEW_PASSWORD, keepSignedIn: false },
  });
  expect(again.status()).toBe(401);
  await page.goto('/dashboard');
  await expect(page).toHaveURL('/signin?next=%2Fdashboard');
});
