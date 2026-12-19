import { type Browser, expect, type Page, test } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { buildExam, button, choose, publishedCard, readCode } from './exams';
import { expectNoSidewaysScroll } from './helpers';
import { resetJoinLimit } from './limits';

// Step 2.8: taking a scheduled exam at /exam/[code]. Runs on both projects; the student pages
// are built for the 390 px phone first. Copy from apps/web/src/features/exam/messages.ts.

const EXAM = 'Data structures homework';
const INSTRUCTIONS = 'Answer every question.\nYou can come back to flagged ones.';
const MCQ = 'Which structure is first in, first out?';
// buildExam's true/false question is 'A tree is a graph.'
const BLANK = 'Binary search runs in O(_____) time.';

/** "2026-12-19T09:05" in this computer's time zone, which the browser shares. */
function localDateTime(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(
    date.getHours(),
  )}:${two(date.getMinutes())}`;
}

/** A teacher publishes a scheduled exam, open from an hour ago to three hours from now. */
async function publishScheduledExam(browser: Browser, minutes: number): Promise<string> {
  const context = await browser.newContext({ baseURL: WEB_URL });
  const page = await context.newPage();
  await signIn(page, await createTeacher(context.request, 'Ousmane Ba'));
  await buildExam(page, EXAM, MCQ, 'Queue', { minutes, instructions: INSTRUCTIONS });

  await button(page, 'Add question').click();
  await page.getByRole('menuitem', { name: 'Fill in the blank' }).click();
  const stem = page.getByRole('textbox', { name: 'Question text', exact: true });
  await expect(stem).toBeFocused();
  await stem.fill(BLANK);
  const accepted = page.getByRole('textbox', { name: 'Accepted answers', exact: true });
  await accepted.fill('log n');
  await accepted.press('Enter');
  await expect(page.getByRole('region', { name: 'Publish checklist' })).toContainText(
    'Ready to publish',
  );

  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Scheduled (homework or exam window)');
  const now = Date.now();
  await page.getByLabel('Opens').fill(localDateTime(new Date(now - 60 * 60_000)));
  await page.getByLabel('Closes').fill(localDateTime(new Date(now + 3 * 60 * 60_000)));
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toBeFocused();
  const code = await readCode(page);
  await context.close();
  return code;
}

/** Joins with the /j/ link; a scheduled session opens /exam/[code], not the lobby. */
async function join(page: Page, code: string, name: string) {
  await page.goto(`/j/${code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(name);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));
}

const timer = (page: Page) => page.getByRole('timer', { name: 'Time left' });
const saveStatus = (page: Page) => page.getByRole('status').filter({ hasText: /^Saved$|Saving…/ });
const stemHeading = (page: Page) => page.getByRole('heading', { level: 1 });

async function expectSaved(page: Page) {
  await expect(saveStatus(page)).toHaveText('Saved');
}

/** Answers the question on screen, whichever it is: the questions are shuffled. */
async function answerCurrent(page: Page) {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out')) await choose(page, 'Queue');
  else if (stem.includes('tree')) await choose(page, 'True');
  else await page.getByRole('textbox', { name: 'Your answer' }).fill('log n');
  // Not saved until the server has it.
  await expect(saveStatus(page)).toHaveText(/Saving…|Saved/);
  await expectSaved(page);
}

/** The answer on screen is the one answerCurrent gave. */
async function expectAnswered(page: Page) {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out'))
    await expect(page.getByRole('radio', { name: 'Queue' })).toBeChecked();
  else if (stem.includes('tree'))
    await expect(page.getByRole('radio', { name: 'True' })).toBeChecked();
  else await expect(page.getByRole('textbox', { name: 'Your answer' })).toHaveValue('log n');
}

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

test.describe('a scheduled exam', () => {
  let code: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    code = await publishScheduledExam(browser, 15);
  });

  test('start, answer, flag, refresh, then review', async ({ page }) => {
    test.slow();
    await join(page, code, 'Mamadou Diallo');

    // Start screen.
    await expect(stemHeading(page)).toHaveText(EXAM);
    await expect(page.getByText(/^Time limit: 15 min · closes (at|on) /)).toBeVisible();
    await expect(page.getByText('Instructions', { exact: true })).toBeVisible();
    await expect(page.getByText('Answer every question.')).toBeVisible();
    await expect(page.getByText('Monitored exam · tab changes are recorded')).toBeVisible();
    await expect(page.getByText('The timer starts when you press Start exam.')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await button(page, 'Start exam').click();

    // The exam.
    await expect(timer(page)).toHaveText(/^1[45]:\d\d$/);
    await expect(page.getByText('Question 1 of 3', { exact: false })).toBeVisible();
    await expect(button(page, 'Mute sound')).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(page);
    await expectNoSidewaysScroll(page);

    await answerCurrent(page);
    await button(page, 'Flag for review').click();
    await expect(button(page, 'Flagged')).toHaveAttribute('aria-pressed', 'true');
    await expectNoSidewaysScroll(page);
    await button(page, 'Next').click();
    await answerCurrent(page);
    await expectNoSidewaysScroll(page);
    await button(page, 'Next').click();
    await answerCurrent(page);
    await expectNoSidewaysScroll(page);
    await expect(page.getByRole('progressbar', { name: 'Questions answered' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );

    // A refresh keeps the answers, the flag and the running timer.
    await page.reload();
    await expect(button(page, 'Question 1, answered, flagged')).toBeVisible();
    await expect(button(page, 'Question 2, answered')).toBeVisible();
    await expect(button(page, 'Question 3, answered')).toBeVisible();
    await expect(button(page, 'Flagged')).toHaveAttribute('aria-pressed', 'true');
    await expectAnswered(page);
    const before = await timer(page).innerText();
    expect(before).toMatch(/^1[0-4]:\d\d$/);
    await expect(timer(page)).not.toHaveText(before);
    await button(page, 'Question 2, answered').click();
    await expectAnswered(page);
    await button(page, 'Next').click();
    await expectAnswered(page);
    await expectNoSidewaysScroll(page);

    // Dark mode.
    await button(page, 'Switch to dark mode').click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expectNoSidewaysScroll(page);

    // The last question opens the review, which goes back to the questions.
    await button(page, 'Review and submit').click();
    const dialog = page.getByRole('dialog', { name: 'Submit your exam?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('3 of 3 answered');
    await expect(dialog).toContainText('1 flagged');
    await expect(dialog.getByRole('button', { name: 'Question 1', exact: true })).toBeVisible();
    await expect(dialog).toContainText('You can’t change your answers after you submit.');
    await expect(dialog.getByRole('button', { name: 'Submit exam' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await dialog.getByRole('button', { name: 'Keep working' }).click();
    await expect(dialog).toBeHidden();
    await expect(button(page, 'Review and submit')).toBeEnabled();
  });
});

test.describe('the last minute', () => {
  let code: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    // The shortest time limit the builder allows above a minute.
    code = await publishScheduledExam(browser, 2);
  });

  test('turns the timer amber and shows a toast at one minute', async ({ page }) => {
    // The page's clock runs on its own until the test moves it forward. Only Date jumps:
    // the socket's timers keep their pace, so the connection stays up.
    await page.clock.install();
    await join(page, code, 'Awa Sarr');
    await button(page, 'Start exam').click();
    await expect(timer(page)).toHaveText(/^[12]:\d\d$/);
    await expect(timer(page)).not.toHaveClass(/bg-warning-soft/);

    await page.clock.setSystemTime(Date.now() + 65_000);
    await expect(timer(page)).toHaveText(/^0:[0-5]\d$/);
    await expect(timer(page)).toHaveClass(/bg-warning-soft/);
    await expect(
      page.locator('[data-sonner-toast]').filter({ hasText: '1 minute left' }),
    ).toBeVisible();
    await expect(page.getByTestId('timer-announcer')).toHaveText('1 minute left');
    await expectNoSidewaysScroll(page);
  });
});
