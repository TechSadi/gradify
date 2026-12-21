import { expect, type Page } from '@playwright/test';
import { button, choose } from './exams';
import { expectNoSidewaysScroll } from './helpers';
import { resetJoinLimit } from './limits';
import { BLANK, EXAM, join, MCQ, publishScheduledExam, TEACHER } from './student';
import { test } from './test';

// Steps 2.8 and 2.9: taking and submitting a scheduled exam at /exam/[code]. Runs on both
// projects; the student pages are built for the 390 px phone first. Copy from
// apps/web/src/features/exam/messages.ts. The exam is in ./student.ts.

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

  test('review the unanswered and flagged questions, submit, then see the score', async ({
    page,
  }) => {
    test.slow();
    const name = 'Fatou Ndiaye';
    await join(page, code, name);
    await button(page, 'Start exam').click();
    await expect(timer(page)).toHaveText(/^1[45]:\d\d$/);

    // Question 1 answered and flagged, question 2 skipped, question 3 answered.
    await answerCurrent(page);
    await button(page, 'Flag for review').click();
    await expect(button(page, 'Flagged')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Next').click();
    await button(page, 'Next').click();
    await answerCurrent(page);

    const dialog = page.getByRole('dialog', { name: 'Submit your exam?' });
    const list = (title: string) => dialog.locator('section').filter({ hasText: title });
    await button(page, 'Review and submit').click();
    await expect(dialog).toContainText('2 of 3 answered');
    await expect(list('1 unanswered').getByRole('button')).toHaveText(['Question 2']);
    await expect(list('1 flagged').getByRole('button')).toHaveText(['Question 1']);
    await expectNoSidewaysScroll(page);

    // The unanswered one opens its question.
    await list('1 unanswered').getByRole('button', { name: 'Question 2' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Question 2 of 3', { exact: false })).toBeVisible();
    await answerCurrent(page);
    await button(page, 'Next').click();
    await button(page, 'Review and submit').click();
    await expect(dialog).toContainText('3 of 3 answered');
    await expect(dialog).toContainText('You have answered every question.');
    await expect(list('1 flagged').getByRole('button')).toHaveText(['Question 1']);
    await dialog.getByRole('button', { name: 'Submit exam' }).click();

    // The result: the score only. answerCurrent picks 'Queue', and buildExam's key is 'Stack',
    // so 2 of the 3 one-point questions are right.
    const expectResult = async () => {
      await expect(page).toHaveURL(new RegExp(`/exam/${code}/done$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Submitted. Well done, ${name}!`,
      );
      await expect(page.getByText(`${EXAM} · ${TEACHER}`)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
      await expect(page.getByText('2 / 3 · 67%', { exact: true })).toBeAttached();
      await expect(page.getByText('/ 3', { exact: true })).toBeVisible();
      await expect(page.getByText('67%', { exact: true })).toBeVisible();
      await expect(
        page.getByText(
          'Your teacher will share the answers and feedback. You can close this tab now.',
        ),
      ).toBeVisible();
    };
    await expectResult();
    await expectNoSidewaysScroll(page);
    // No question, answer or key reaches the page.
    const text = await page.locator('body').innerText();
    for (const secret of [MCQ, BLANK, 'A tree is a graph.', 'Queue', 'Stack', 'log n']) {
      expect(text).not.toContain(secret);
    }

    // A reload keeps the score, and the exam page now sends the student here.
    await page.reload();
    await expectResult();
    // Without the tab's cached copy, the page asks GET /api/student/attempt/result.
    await page.evaluate(() => {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith('gr_rs_')) sessionStorage.removeItem(key);
      }
    });
    const fromServer = page.waitForResponse(
      (response) => response.url().endsWith('/api/student/attempt/result') && response.ok(),
    );
    await page.reload();
    await fromServer;
    await expectResult();
    await page.goto(`/exam/${code}`);
    await expectResult();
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
