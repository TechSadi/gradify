import { type APIRequestContext, type Browser, devices, expect, type Page } from '@playwright/test';
import { signIn, WEB_URL } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button, choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';
import { publishLiveExam } from './live';
import { networkSwitch } from './network';
import {
  answerCurrent,
  BLANK,
  expectAnswered,
  join,
  MCQ,
  publishScheduledExam,
  TRUE_FALSE,
} from './student';
import { test } from './test';

// Step 3.7: never lose an answer (docs/ARCHITECTURE.md, Autosave - Offline queue and Submit). A
// student on a 390 px phone loses the network during the exam. What the server has is read from
// the API, not from the page: the page also shows answers that are only on the device.
// Step 3.8: a timer that reaches 0:00 on a phone that missed a pause doesn't submit the exam.

const QUESTIONS = 3;
const OFFLINE = 'Offline · answers saved on this device';
/** Socket.IO's backoff, in case the browser's `online` event is missed: up to ~15 s. */
const RECONNECT = { timeout: 30_000 };

const saveStatus = (page: Page) =>
  page.getByRole('status').filter({ hasText: /Saved|Saving…|Offline/ });
const banner = (page: Page) => page.getByRole('status').filter({ hasText: 'Connection lost' });

/** Joins on a phone with a network switch and starts the exam. */
async function startOnPhone(browser: Browser, code: string, name: string) {
  const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  const network = await networkSwitch(context);
  const page = await context.newPage();
  resetJoinLimit();
  await join(page, code, name);
  await button(page, 'Start exam').click();
  await expect(page.getByRole('timer', { name: 'Time left' })).toBeVisible();
  await network.examConnected();
  await expect(saveStatus(page)).toHaveText('Saved');
  return { context, network, page };
}

/** The tab's student token (apps/web/src/features/join/studentApi.ts). */
async function studentToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((name) => name.startsWith('gr_st_'));
    return key ? sessionStorage.getItem(key) : null;
  });
  if (!token) throw new Error('No student token in sessionStorage');
  return token;
}

/** The part of studentAttemptSchema used here (e2e doesn't depend on packages/shared). */
interface StudentAttempt {
  questions: { id: string; stem: string; options?: { id: string; text: string }[] }[];
  answers: Record<string, { response: { optionId?: string; value?: boolean; text?: string } }>;
}

/**
 * The answers the server has, by question text. `request` is the test's own, not the phone's, so
 * it also works while the phone is offline.
 */
async function savedAnswers(request: APIRequestContext, token: string) {
  const res = await request.get('/api/student/attempt', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status(), await res.text()).toBe(200);
  const { questions, answers } = (await res.json()) as StudentAttempt;
  return Object.fromEntries(
    questions.flatMap(({ id, stem, options }) => {
      const response = answers[id]?.response;
      if (!response) return [];
      const option = options?.find((candidate) => candidate.id === response.optionId);
      return [[stem, option?.text ?? response.value ?? response.text]];
    }),
  );
}

/** What answerCurrent gives on the three questions. */
const ALL_ANSWERS = { [MCQ]: 'Queue', [TRUE_FALSE]: true, [BLANK]: 'log n' };

/** Answers every question from the first one on; ends on the last. */
async function answerAll(page: Page, option?: 'Queue' | 'Stack') {
  for (let number = 1; number <= QUESTIONS; number++) {
    await answerCurrent(page, option);
    await expect(button(page, `Question ${number}, answered`)).toBeVisible();
    if (number < QUESTIONS) await button(page, 'Next').click();
  }
}

test.describe('losing the network during an exam', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'WebKit 390 px only');

  let code: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    code = await publishScheduledExam(browser, 30);
  });

  test.beforeEach(() => test.setTimeout(180_000));

  test('three answers given offline reach the server after the reconnect', async ({
    browser,
    request,
  }) => {
    const { context, network, page } = await startOnPhone(browser, code, 'Awa Ndiaye');
    const token = await studentToken(page);
    expect(page.viewportSize()?.width).toBe(390);

    // Offline shows even with nothing waiting; the banner follows after 3 s.
    await network.goOffline();
    await expect(saveStatus(page)).toContainText(OFFLINE);
    await answerAll(page);
    await expect(saveStatus(page)).toContainText(OFFLINE);
    await expect(saveStatus(page).getByText('Offline', { exact: true })).toBeVisible();
    await expect(banner(page)).toHaveText(
      'Connection lost, reconnecting…Don’t worry, your answers are saved and your timer is kept on the server. Stay on this page.',
    );
    const retry = button(page, 'Retry now');
    await expect(retry).toBeVisible();
    expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    // Still no network: trying doesn't hide the banner or lose anything.
    await retry.click();
    await expect(banner(page)).toBeVisible();
    expect(await savedAnswers(request, token), 'nothing has reached the server yet').toEqual({});

    const phone = page.viewportSize();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await expect(banner(page)).toBeVisible();
        await expectNoSidewaysScroll(page);
      }
      if (phone) await page.setViewportSize(phone);
      await expectNoA11yViolations(page, { label: `the lost connection banner, ${colorScheme}` });
    }

    await network.goOnline();
    await expect(saveStatus(page)).toHaveText('Saved', RECONNECT);
    await expect(banner(page)).toHaveCount(0);
    expect(await savedAnswers(request, token)).toEqual(ALL_ANSWERS);
    await context.close();
  });

  test('answers survive a tab closed while offline', async ({ browser, request }) => {
    const { context, network, page } = await startOnPhone(browser, code, 'Moussa Diop');
    const token = await studentToken(page);

    await network.goOffline();
    await expect(saveStatus(page)).toContainText(OFFLINE);
    await answerAll(page);
    // sessionStorage goes with the tab: only the queue on the device still has the answers.
    await page.close();
    await network.goOnline();
    expect(await savedAnswers(request, token), 'nothing has reached the server yet').toEqual({});

    const reopened = await context.newPage();
    await reopened.goto(`/exam/${code}`);
    for (let number = 1; number <= QUESTIONS; number++) {
      await button(reopened, `Question ${number}, answered`).click();
      await expectAnswered(reopened);
    }
    await expect(saveStatus(reopened)).toHaveText('Saved', RECONNECT);
    expect(await savedAnswers(request, await studentToken(reopened))).toEqual(ALL_ANSWERS);
    await expectNoSidewaysScroll(reopened);
    await context.close();
  });

  test('an exam submitted while offline is handed in with every answer', async ({ browser }) => {
    const { context, network, page } = await startOnPhone(browser, code, 'Khady Sarr');

    await network.goOffline();
    await expect(saveStatus(page)).toContainText(OFFLINE);
    // All three right, so a lost answer would show in the score.
    await answerAll(page, 'Stack');
    await button(page, 'Review and submit').click();
    const dialog = page.getByRole('dialog', { name: 'Submit your exam?' });
    await expect(dialog).toContainText('3 of 3 answered');
    await dialog.getByRole('button', { name: 'Submit exam' }).click();

    // It waits for the connection: no error, and the exam is still open.
    const submitting = page.getByRole('status').filter({ hasText: 'Submitting your answers…' });
    await expect(submitting).toBeVisible();
    await expect(banner(page)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));

    await network.goOnline();
    await expect(page).toHaveURL(new RegExp(`/exam/${code}/done$`), RECONNECT);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Submitted. Well done, Khady Sarr!',
    );
    await expect(page.getByText('3 / 3 · 100%', { exact: true })).toBeAttached();
    await expect(page.getByText(/Some answers were not saved/)).toHaveCount(0);
    await context.close();
  });
});

test('a pause missed while offline is not a submit when the phone’s timer reaches zero', async ({
  browser,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'WebKit 390 px only');
  // Publishing, then a one-minute exam (the shortest there is) waited out in real time.
  test.setTimeout(300_000);
  const student = 'Seynabou Ly';
  const exam = await publishLiveExam(browser, 'Alioune Badji', 'Quick sort check', { minutes: 1 });
  const teacherContext = await browser.newContext({ baseURL: WEB_URL });
  const teacher = await teacherContext.newPage();
  await signIn(teacher, exam.teacher);
  await teacher.goto(exam.livePath);

  // joinFromPhone, with a network switch. The phone keeps one socket route for both pages.
  const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  const network = await networkSwitch(context);
  const page = await context.newPage();
  resetJoinLimit();
  await page.goto(`/j/${exam.code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(student);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${exam.code}/lobby$`));
  await expect(teacher.getByRole('row', { name: student })).toContainText('Waiting');

  await button(teacher, 'Start exam').click();
  const timer = page.getByRole('timer', { name: 'Time left' });
  await expect(timer).toBeVisible();
  await network.examConnected();
  /** Both answers right, so the score shows that both counted. */
  const answerRight = async () => {
    const stem = await page.getByRole('heading', { level: 1 }).innerText();
    await choose(page, stem.includes('no cycles') ? 'Stack' : 'True');
  };
  await answerRight();
  await expect(saveStatus(page)).toHaveText('Saved');

  // Offline first, so the phone never hears of the pause; its own clock runs on to zero.
  await network.goOffline();
  await expect(saveStatus(page)).toContainText(OFFLINE);
  await button(teacher, 'Pause').click();
  await expect(button(teacher, 'Resume')).toBeVisible();
  const timeLeft = teacher.getByTestId('live-time-left');
  const frozen = await timeLeft.innerText();
  const submitting = page.getByRole('status').filter({ hasText: 'Submitting your answers…' });
  await expect(submitting).toBeVisible({ timeout: 70_000 });
  await expect(timer).toHaveText('0:00');

  // Back online: paused with time left, not submitted.
  await network.goOnline();
  const paused = page.getByRole('dialog', { name: 'Paused by your teacher' });
  await expect(paused).toBeVisible(RECONNECT);
  await expect(submitting).toBeHidden();
  await expect(timer).toHaveText(frozen);
  await expect(page).toHaveURL(new RegExp(`/exam/${exam.code}$`));
  await expect(teacher.getByTestId('live-submitted')).toHaveText('0 of 1 submitted');
  await expectNoSidewaysScroll(page);

  // Resumed: the student answers the other question and submits it themselves.
  await button(teacher, 'Resume').click();
  await expect(paused).toBeHidden();
  await button(page, 'Next').click();
  await answerRight();
  await expect(saveStatus(page)).toHaveText('Saved');
  await button(page, 'Review and submit').click();
  const dialog = page.getByRole('dialog', { name: 'Submit your exam?' });
  await expect(dialog).toContainText('2 of 2 answered');
  await dialog.getByRole('button', { name: 'Submit exam' }).click();
  await expect(page).toHaveURL(new RegExp(`/exam/${exam.code}/done$`));
  // Not "Time’s up": the student submitted it.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `Submitted. Well done, ${student}!`,
  );
  await expect(page.getByText('2 / 2 · 100%', { exact: true })).toBeAttached();
  await expect(teacher.getByTestId('live-submitted')).toHaveText('1 of 1 submitted');

  await context.close();
  await teacherContext.close();
});
