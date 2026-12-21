import { expect, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { button } from './exams';
import { expectNoSidewaysScroll } from './helpers';
import { resetJoinLimit } from './limits';
import { EXAM, publishScheduledExam } from './student';
import { test } from './test';

// Step 2.10: axe on every student page, WCAG 2.2 A and AA (CLAUDE.md, UI rules). Runs on both
// projects, so the 390 px phone layout is checked too, along with its sideways scroll.

let code: string;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  code = await publishScheduledExam(browser, 15);
});

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

const stemHeading = (page: Page) => page.getByRole('heading', { level: 1 });

async function check(page: Page, label: string) {
  await expectNoSidewaysScroll(page);
  await expectNoA11yViolations(page, { label });
}

test('the student pages have no WCAG 2.2 AA violations, light and dark', async ({ page }) => {
  test.slow();

  // Join: the code step, then the name step.
  await page.goto('/join');
  await expect(page.getByRole('heading', { level: 1, name: 'Student' })).toBeVisible();
  await check(page, 'join, code step');
  await page.getByRole('textbox', { name: 'Exam code' }).fill(code);
  await button(page, 'Next').click();
  await expect(page.getByText('EXAM FOUND', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Your full name' })).toBeVisible();
  await check(page, 'join, name step');

  // The start screen.
  await page.getByRole('textbox', { name: 'Your full name' }).fill('Mariama Bah');
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));
  await expect(stemHeading(page)).toHaveText(EXAM);
  await expect(button(page, 'Start exam')).toBeVisible();
  await check(page, 'start screen');

  // The exam, light then dark.
  await button(page, 'Start exam').click();
  await expect(page.getByRole('timer', { name: 'Time left' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await check(page, 'exam screen, light');
  await button(page, 'Switch to dark mode').click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await check(page, 'exam screen, dark');

  // The review dialog, from the last question.
  await button(page, 'Next').click();
  await button(page, 'Next').click();
  await button(page, 'Review and submit').click();
  const dialog = page.getByRole('dialog', { name: 'Submit your exam?' });
  await expect(dialog).toBeVisible();
  await check(page, 'submit dialog, dark');

  // The result.
  await dialog.getByRole('button', { name: 'Submit exam' }).click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}/done$`));
  await expect(page.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
  await check(page, 'done page, dark');
  await button(page, 'Switch to light mode').click();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await check(page, 'done page, light');
});
