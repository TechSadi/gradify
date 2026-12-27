import { type Browser, devices, expect, type Locator, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { button, choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';
import { spaced } from './live';
import { emailsTo, emailText } from './mailpit';
import { buildAndPublishScheduledExam, EXAM, type ExamWindow, join } from './student';
import { test } from './test';

// Step 3.5: a scheduled exam opens and closes on its own at the set times, and the teacher can
// end it early (docs/ARCHITECTURE.md, Scheduled exams and The clock). Every open page follows
// without a reload. Publish times are whole minutes, so the first test waits for real ones.
// Step 6.4: a window that closes on its own sends the teacher the results-ready email, if it's on.

const MINUTE = 60_000;
/** Long enough before opening to check the upcoming pages on a slow machine. */
const BEFORE_OPENING = 1.5 * MINUTE;
const OPEN_FOR = 3 * MINUTE;
/** A page follows a boundary within seconds; the rest is slack for a busy machine. */
const SLACK = 30_000;
/** Long enough to join and start before closing on a slow machine. */
const BEFORE_CLOSING = 1.25 * MINUTE;
const RESULTS_READY = 'Your results are ready';
/** The email reaches Mailpit within a second of the close; this long without one means none. */
const NO_EMAIL_AFTER = 10_000;

const ANSWERING = 'Coumba Diop';
const READING = 'Ibrahima Sarr';

const title = (page: Page) => page.getByRole('heading', { level: 1 });
const roster = (page: Page) => page.getByRole('table', { name: 'Joined so far' });
const row = (scope: Page | Locator, name: string) =>
  scope.getByRole('row').filter({ hasText: name });
const timer = (page: Page) => page.getByRole('timer', { name: 'Time left' });
const until = (date: Date) => Math.max(0, date.getTime() - Date.now()) + SLACK;

/** The page on this project and, on the desktop project, every width in CLAUDE.md's UI rules. */
async function fitsEveryWidth(page: Page, what: string, isPhone: boolean) {
  await expectNoA11yViolations(page, { label: what });
  await test.step(`${what} on this project`, () => expectNoSidewaysScroll(page));
  const before = page.viewportSize();
  for (const width of isPhone ? [360] : WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await test.step(`${what} at ${width} px`, () => expectNoSidewaysScroll(page));
  }
  if (before) await page.setViewportSize(before);
}

/** A student's own phone, 390 px wide. */
async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  return context.newPage();
}

/** A phone screen fits and is accessible. */
async function fitsPhone(page: Page, what: string) {
  expect(page.viewportSize()?.width).toBe(390);
  await expectNoA11yViolations(page, { label: what });
  await test.step(what, () => expectNoSidewaysScroll(page));
}

/** Starts the exam and answers the question on screen, whichever it is: they are shuffled. */
async function startAndAnswer(page: Page) {
  await button(page, 'Start exam').click();
  await expect(timer(page)).toBeVisible();
  const stem = await title(page).innerText();
  if (stem.includes('first in, first out')) await choose(page, 'Queue');
  else if (stem.includes('tree')) await choose(page, 'True');
  else await page.getByRole('textbox', { name: 'Your answer' }).fill('log n');
  await expect(button(page, 'Question 1, answered')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
}

/** Opens the live view of the teacher's only session, from the Sessions page. */
async function openLiveView(page: Page, code: string) {
  await page.goto('/sessions');
  await page
    .getByRole('region', { name: 'Sessions table' })
    .getByRole('row')
    .filter({ hasText: spaced(code) })
    .getByRole('link', { name: 'Open live view' })
    .click();
  await expect(page).toHaveURL(/\/sessions\/[^/]+\/live$/);
  await expect(title(page)).toHaveText(EXAM);
}

async function expectClosedCard(page: Page, timeout?: number) {
  await expect(title(page)).toHaveText('This exam is closed', timeout ? { timeout } : {});
  await expect(page.getByText(/^The exam window has ended/)).toBeVisible();
  await expect(button(page, 'Join a different exam')).toBeVisible();
}

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

test('a scheduled exam opens and closes on its own at the set times', async ({
  browser,
  page,
  request,
}, testInfo) => {
  // Building the exam, then up to 5.5 minutes of real window.
  test.setTimeout(900_000);
  const isPhone = isPhoneProject(testInfo);
  const teacher = await createTeacher(request, 'Awa Gaye');
  await signIn(page, teacher);
  let times: ExamWindow | undefined;
  const code = await buildAndPublishScheduledExam(page, 15, () => {
    const opens = new Date(Math.ceil((Date.now() + BEFORE_OPENING) / MINUTE) * MINUTE);
    times = { opens, closes: new Date(opens.getTime() + OPEN_FOR) };
    return times;
  });
  if (!times) throw new Error('The exam was published without a window');
  const { opens, closes } = times;

  // Before it opens: a student gets the not-open card, with the time.
  const answering = await phone(browser);
  await answering.goto(`/j/${code}`);
  await expect(title(answering)).toHaveText('This exam hasn’t opened yet');
  await expect(
    answering.getByText(
      new RegExp(`^${EXAM} opens on .+ at \\d{2}:\\d{2}\\. Come back then with the same code\\.$`),
    ),
  ).toBeVisible();
  await fitsPhone(answering, 'not open yet');

  // The teacher's live view, still upcoming: the code to share, nothing to start or end.
  await openLiveView(page, code);
  await expect(page.getByText(/^3 questions · 15 min · Opens .*\d{2}:\d{2}$/)).toBeVisible();
  await expect(page.getByText(spaced(code))).toBeVisible();
  await expect(button(page, 'Start exam')).toBeHidden();
  await expect(button(page, 'End exam now')).toBeHidden();
  await fitsEveryWidth(page, 'live view, upcoming', isPhone);

  // It opens, and the teacher's page follows by itself.
  const openLine = page.getByText(/^3 questions · 15 min · Open until .*\d{2}:\d{2}$/);
  await expect(openLine).toBeVisible({ timeout: until(opens) });
  expect(Date.now()).toBeGreaterThanOrEqual(opens.getTime() - 1_000);
  await expect(button(page, 'End exam now')).toBeVisible();
  await expect(button(page, 'Pause')).toBeHidden();

  // One student answers; another stays on the instructions.
  await join(answering, code, ANSWERING);
  const reading = await phone(browser);
  await join(reading, code, READING);
  await expect(button(reading, 'Start exam')).toBeVisible();
  await startAndAnswer(answering);
  // 15 minutes, but never past closing.
  await expect(timer(answering)).toHaveText(/^0?[0-2]:\d{2}$/);
  await expect(row(roster(page), ANSWERING)).toContainText('Answering');
  await expect(row(roster(page), READING)).toContainText('Waiting');
  await fitsPhone(reading, 'Start screen');
  await fitsEveryWidth(page, 'live view, open', isPhone);
  // Still here, though joined a while ago: the Start screen keeps them connected.
  await expect(row(roster(page), READING)).toContainText('Waiting');

  // It closes. Nobody pressed anything.
  await expect(page.getByRole('heading', { name: 'Exam ended' })).toBeVisible({
    timeout: until(closes),
  });
  expect(Date.now()).toBeGreaterThanOrEqual(closes.getTime() - 1_000);
  await expect(title(answering)).toHaveText('Time’s up', { timeout: SLACK });
  await expect(answering).toHaveURL(new RegExp(`/exam/${code}/done$`));
  await expect(answering.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
  await expect(answering.getByText(/Some answers were not saved/)).toBeHidden();
  await expectClosedCard(reading, SLACK);
  await fitsPhone(answering, 'Time’s up');
  await fitsPhone(reading, 'closed, from the Start screen');

  await expect(page.getByText('3 questions · 15 min · Scheduled exam')).toBeVisible();
  await expect(button(page, 'End exam now')).toBeHidden();
  await expect(row(page, ANSWERING)).toContainText('Submitted');
  await fitsEveryWidth(page, 'live view, ended', isPhone);

  // One email to the teacher, with a link to these results.
  const resultsEmails = () => emailsTo(request, teacher.email, RESULTS_READY);
  await expect.poll(async () => (await resultsEmails()).length, { timeout: SLACK }).toBe(1);
  const [email] = await resultsEmails();
  if (!email) throw new Error('The results-ready email is gone');
  expect(email.subject).toBe(RESULTS_READY);
  const sessionId = /\/sessions\/([^/]+)\/live$/.exec(page.url())?.[1];
  if (!sessionId) throw new Error(`No session id in ${page.url()}`);
  const text = await emailText(request, email.id);
  expect(text).toContain(`${EXAM} has closed.`);
  expect(text.split(/\s+/)).toContain(`${WEB_URL}/sessions/${sessionId}/results`);

  await answering.context().close();
  await reading.context().close();
});

test('no email when the window closes with "Results are ready" off', async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.skip(isPhoneProject(testInfo), 'runs on desktop; settings.spec.ts checks the phone layout');
  // Building the exam, then up to 2.25 minutes of real window.
  test.setTimeout(600_000);
  const teacher = await createTeacher(request, 'Fatou Ndoye');
  await signIn(page, teacher);

  await page.goto('/settings?tab=notifications');
  const resultsReady = page.getByRole('switch', { name: 'Results are ready' });
  await expect(resultsReady).toBeChecked();
  const saved = page.waitForResponse(
    (res) => res.url().endsWith('/api/users/me') && res.request().method() === 'PATCH',
  );
  await resultsReady.click();
  expect((await saved).status()).toBe(200);
  await expect(resultsReady).not.toBeChecked();

  // Already open; closes at the first whole minute that leaves time to start.
  let closes: Date | undefined;
  const code = await buildAndPublishScheduledExam(page, 15, () => {
    closes = new Date(Math.ceil((Date.now() + BEFORE_CLOSING) / MINUTE) * MINUTE);
    return { opens: new Date(Date.now() - 60 * MINUTE), closes };
  });
  if (!closes) throw new Error('The exam was published without a window');
  const answering = await phone(browser);
  await join(answering, code, ANSWERING);
  await startAndAnswer(answering);

  // It closes by itself, with a student who started: only the switch holds the email back.
  await openLiveView(page, code);
  await expect(row(roster(page), ANSWERING)).toContainText('Answering');
  await expect(page.getByRole('heading', { name: 'Exam ended' })).toBeVisible({
    timeout: until(closes),
  });
  expect(Date.now()).toBeGreaterThanOrEqual(closes.getTime() - 1_000);
  await expect(row(page, ANSWERING)).toContainText('Submitted', { timeout: SLACK });
  await page.waitForTimeout(NO_EMAIL_AFTER);
  expect(await emailsTo(request, teacher.email, RESULTS_READY)).toEqual([]);

  await answering.context().close();
});

test('the teacher ends a scheduled exam early', async ({ browser, page, request }, testInfo) => {
  test.setTimeout(480_000);
  const isPhone = isPhoneProject(testInfo);
  await signIn(page, await createTeacher(request, 'Moussa Faye'));
  const code = await buildAndPublishScheduledExam(page, 15);

  const answering = await phone(browser);
  await join(answering, code, ANSWERING);
  await startAndAnswer(answering);
  const reading = await phone(browser);
  await join(reading, code, READING);
  await expect(button(reading, 'Start exam')).toBeVisible();

  await openLiveView(page, code);
  await expect(row(roster(page), ANSWERING)).toContainText('Answering');
  await expect(row(roster(page), READING)).toContainText('Waiting');
  await button(page, 'End exam now').click();
  const dialog = page.getByRole('dialog', { name: 'End the exam now?' });
  await expect(dialog).toContainText(
    'Everyone still working is submitted with the answers they’ve saved. This can’t be undone.',
  );
  await fitsEveryWidth(page, 'End dialog', isPhone);
  await dialog.getByRole('button', { name: 'End exam now' }).click();

  await expect(page.getByRole('heading', { name: 'Exam ended' })).toBeVisible();
  await expect(row(page, ANSWERING)).toContainText('Submitted');
  await expect(title(answering)).toHaveText(`Submitted. Well done, ${ANSWERING}!`);
  await expectClosedCard(reading);

  // The window was open for hours more: a newcomer can't get in.
  const newcomer = await phone(browser);
  await newcomer.goto(`/j/${code}`);
  await expectClosedCard(newcomer);
  await fitsPhone(newcomer, 'closed, for a newcomer');

  for (const student of [answering, reading, newcomer]) await student.context().close();
});
