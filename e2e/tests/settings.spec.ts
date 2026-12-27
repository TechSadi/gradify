import { expect, type Locator, type Page } from '@playwright/test';
import { accountButton, createTeacher, FROM_WEB, signIn } from './accounts';
import { resetSignInLimit } from './limits';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { test } from './test';

// Step 1.7: the dashboard and Settings > Profile and sign-in. Step 6.4: Settings > Notifications.

const NEW_PASSWORD = 'a brand new passphrase for e2e';

/** The Save button turns on once something changed; React must have hydrated first. */
async function openSettings(page: Page, query = '') {
  await page.goto(`/settings${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Account settings' })).toBeVisible();
}

/** Which switch gets a touch `dx`, `dy` from its middle, if any. Scrolled clear of the bars. */
const switchAt = (control: Locator, dx: number, dy: number) =>
  control.evaluate(
    (element, [x, y]) => {
      element.scrollIntoView({ block: 'center' });
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.left + box.width / 2 + x,
        box.top + box.height / 2 + y,
      );
      return element.contains(hit);
    },
    [dx, dy] as const,
  );

/** The switch is 40 x 24 px; its touch area reaches 44 px, past the box a locator measures. */
async function expectTouchArea(control: Locator) {
  for (const [dx, dy] of [
    [0, -21.5],
    [0, 21.5],
    [-21.5, 0],
    [21.5, 0],
  ] as const) {
    expect(await switchAt(control, dx, dy), `a touch ${dx}, ${dy} px from the middle`).toBe(true);
  }
}

/** The switch stays on the right of its text, on the same line, instead of wrapping below. */
async function expectRightOf(control: Locator, texts: Locator[]) {
  const box = await control.boundingBox();
  if (!box) throw new Error('The switch has no box');
  const boxes = [];
  for (const text of texts) {
    const textBox = await text.boundingBox();
    if (!textBox) throw new Error('The text has no box');
    expect(textBox.x + textBox.width).toBeLessThanOrEqual(box.x);
    boxes.push(textBox);
  }
  const middle = box.y + box.height / 2;
  expect(middle).toBeGreaterThan(Math.min(...boxes.map((text) => text.y)));
  expect(middle).toBeLessThan(Math.max(...boxes.map((text) => text.y + text.height)));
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
    /Average score\s*—/,
  ]);
  // Plans and usage are hidden while the app is free (step 3.8).
  await expect(page.getByText(/free plan|attempts this month/i)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'No exams yet' })).toBeVisible();
  await page.getByRole('tab', { name: 'Drafts' }).click();
  await expect(page.getByRole('heading', { name: 'No exams yet' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('Settings fits a phone: tabs, rows and dialogs', async ({ page, request }, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'the 390 px phone project');
  // Its own teacher: the email choices change below.
  await signIn(page, await createTeacher(request, 'Binta Sow'));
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

  // No plan or usage while the app is free (step 3.8).
  await expect(page.getByRole('tab')).toHaveText(['Profile and sign-in', 'Notifications']);

  await page.getByRole('tab', { name: 'Notifications' }).click();
  await expect(page).toHaveURL('/settings?tab=notifications');
  const emails = [
    { name: 'Results are ready', description: 'Email me when a scheduled exam closes' },
    {
      name: 'Import finished',
      description: 'Email me when a PDF or Word import is ready to review',
    },
  ];
  const switchOf = (name: string) => page.getByRole('switch', { name });
  await expect(page.getByRole('switch')).toHaveCount(emails.length);
  await expect(page.getByText('Usage limits')).toHaveCount(0);
  await expect(page.getByText(/coming soon/i)).toHaveCount(0);

  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await test.step(`Notifications at ${width} px`, async () => {
      await expectNoSidewaysScroll(page);
      for (const { name, description } of emails) {
        await expectRightOf(switchOf(name), [
          page.getByText(name, { exact: true }),
          page.getByText(description, { exact: true }),
        ]);
        await expectTouchArea(switchOf(name));
      }
    });
  }

  // Both start on. Each saves at once, and is still off after a reload.
  for (const { name } of emails) {
    await expect(switchOf(name)).toBeEnabled();
    await expect(switchOf(name)).toBeChecked();
    const saved = page.waitForResponse(
      (res) => res.url().endsWith('/api/users/me') && res.request().method() === 'PATCH',
    );
    await switchOf(name).click();
    expect((await saved).status()).toBe(200);
    await expect(switchOf(name)).not.toBeChecked();
  }
  await page.reload();
  for (const { name } of emails) await expect(switchOf(name)).not.toBeChecked();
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
  await change.getByLabel('Current password').fill(teacher.password);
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
