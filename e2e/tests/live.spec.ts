import { type Browser, devices, expect, type Page } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button, choose } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { joinFromPhone, type LiveExam, publishLiveExam, spaced } from './live';
import { resetJoinLimit } from './limits';
import { test } from './test';

// Step 3.1: the live classroom in its Lobby state (DESIGN-NOTES 2.2 row 15 and 4.7) and the
// student waiting room (docs/SOCKET-EVENTS.md, live:watch, roster:update and lobby:count).
// Step 3.2: the teacher's Start, Pause, Resume and End exam now (session:*), the student's
// "Paused by your teacher" overlay and the done screen. Copy from
// apps/web/src/features/live/messages.ts, features/join/messages.ts and features/exam/messages.ts.
// Step 3.3: the Running roster's "Submitted HH:mm" and row menu, "Let them continue on another
// device" (participant:allow-rejoin, participant:replaced) and the late joiner's ribbon.
// Step 3.8: Start when everyone who joined has gone; one student submits early; the students'
// timers stop while paused and go on from there; both see their own score. Cancel session ends a
// lobby that won't be used, and moving to another device works with late joining off.

const TEACHER = 'Ibrahima Diallo';
const EXAM = 'Graph theory warm-up';
const FIRST = 'Aminata Kane';
const SECOND = 'Moussa Faye';

/** The "within a second" of the step, plus room for the browser to paint. */
const ROW_TIMEOUT = 1_500;
/** lobby:count goes at most once every 2 s (LOBBY_COUNT_INTERVAL_MS). */
const COUNT_TIMEOUT = 6_000;
/** A closed phone turns Disconnected after the 10 s grace (PRESENCE_GRACE_MS). */
const DISCONNECT_TIMEOUT = 15_000;

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

/** The roster is "Joined so far" in the lobby, and "Students" once the exam has started. */
const lobbyRoster = (page: Page) => page.getByRole('table', { name: 'Joined so far' });
const runningRoster = (page: Page) => page.getByRole('table', { name: 'Students' });
const rosterRow = (page: Page, name: string) => lobbyRoster(page).getByRole('row', { name });
const runningRow = (page: Page, name: string) => runningRoster(page).getByRole('row', { name });
/** The roster's empty state (the refused Start's alert says the same). */
const emptyRoster = (page: Page) =>
  page.locator('p:not([role="alert"])', { hasText: 'No students have joined yet.' });
const joinedCount = (page: Page) =>
  page.locator('p[aria-live]').filter({ hasText: /students? joined/ });
const waitingCount = (page: Page) => page.getByText(/^\d+ students? waiting$/);

test.describe('the lobby', () => {
  let exam: LiveExam;

  // A teacher publishes one live exam per worker; the tests watch its live view.
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    exam = await publishLiveExam(browser, TEACHER, EXAM);
  });

  test('students who join show up on the live view within a second', async ({
    page,
    browser,
  }, testInfo) => {
    // Two extra browsers, axe on two pages and the 10 s grace: slow on a busy machine.
    test.setTimeout(240_000);
    const { code } = exam;
    await signIn(page, exam.teacher);
    await page.goto(exam.livePath);

    // Lobby state, before anyone joins.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);
    await expect(page.getByText('2 questions · 15 min · Live classroom')).toBeVisible();
    await expect(button(page, 'Start exam')).toBeEnabled();
    await expect(page.getByText(spaced(code), { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: 'QR code to join' })).toBeVisible();
    await expect(emptyRoster(page)).toBeVisible();
    await expect(joinedCount(page)).toHaveText('0 students joined');
    await expectNoSidewaysScroll(page);
    await expectNoA11yViolations(page, { label: 'live view, empty' });

    // With nobody here, Start is refused (NO_STUDENTS) and the lobby stays.
    await button(page, 'Start exam').click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'No students have joined yet.' }),
    ).toBeVisible();
    await expect(button(page, 'Start exam')).toBeEnabled();
    await expect(emptyRoster(page)).toBeVisible();

    // Two phones join; each row appears on the teacher's screen within a second.
    const first = await joinFromPhone(browser, code, FIRST);
    await expect(rosterRow(page, FIRST)).toBeVisible({ timeout: ROW_TIMEOUT });
    await expect(rosterRow(page, FIRST)).toContainText('Waiting');
    await expect(joinedCount(page)).toHaveText('1 student joined');

    const second = await joinFromPhone(browser, code, SECOND);
    await expect(rosterRow(page, SECOND)).toBeVisible({ timeout: ROW_TIMEOUT });
    await expect(rosterRow(page, SECOND)).toContainText('Waiting');
    await expect(joinedCount(page)).toHaveText('2 students joined');
    await expect(emptyRoster(page)).toBeHidden();

    // Both waiting rooms count the connected students.
    await expect(waitingCount(first)).toHaveText('2 students waiting', {
      timeout: COUNT_TIMEOUT,
    });
    await expect(waitingCount(second)).toHaveText('2 students waiting', {
      timeout: COUNT_TIMEOUT,
    });
    await expectNoSidewaysScroll(first);
    await expectNoA11yViolations(first, { label: 'student lobby' });

    await expectNoSidewaysScroll(page);
    await expectNoA11yViolations(page, { label: 'live view, two students' });
    if (!isPhoneProject(testInfo)) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await test.step(`live view at ${width} px`, () => expectNoSidewaysScroll(page));
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    // The second phone goes away: after the grace period the teacher sees it, and the other
    // student's count drops. Joined still counts them.
    await second.context().close();
    await expect(rosterRow(page, SECOND)).toContainText('Disconnected', {
      timeout: DISCONNECT_TIMEOUT,
    });
    await expect(rosterRow(page, FIRST)).toContainText('Waiting');
    await expect(joinedCount(page)).toHaveText('2 students joined');
    await expect(waitingCount(first)).toHaveText('1 student waiting', { timeout: COUNT_TIMEOUT });

    // Everybody has gone: Start says so, and doesn't claim that nobody joined.
    await first.context().close();
    await expect(rosterRow(page, FIRST)).toContainText('Disconnected', {
      timeout: DISCONNECT_TIMEOUT,
    });
    await button(page, 'Start exam').click();
    await expect(
      page.getByRole('alert').filter({
        hasText:
          'No students are connected right now. Ask them to reopen the exam page, then try again.',
      }),
    ).toBeVisible();
    await expect(joinedCount(page)).toHaveText('2 students joined');
    await expect(button(page, 'Start exam')).toBeEnabled();
    await expectNoSidewaysScroll(page);
  });

  test('another teacher can’t open the live view', async ({ page, request }) => {
    await signIn(page, await createTeacher(request, 'Rokhaya Mbaye'));
    await page.goto(exam.livePath);
    await expect(page.getByRole('heading', { name: 'We couldn’t find that.' })).toBeVisible();
    await expect(
      page.getByText('This session doesn’t exist, or it belongs to another teacher.'),
    ).toBeVisible();
    await expect(page.getByText(spaced(exam.code), { exact: true })).toBeHidden();
    await expect(lobbyRoster(page)).toBeHidden();
    await expect(runningRoster(page)).toBeHidden();
    await expectNoSidewaysScroll(page);
  });
});

test('a teacher cancels a session nobody started, and the waiting student is told', async ({
  page,
  browser,
}, testInfo) => {
  // Publishing, a phone and axe on two screens: slow on a busy machine.
  test.setTimeout(300_000);
  const exam = await publishLiveExam(browser, 'Astou Diagne', 'Hash tables quiz');
  await signIn(page, exam.teacher);
  await page.goto(exam.livePath);
  const student = await joinFromPhone(browser, exam.code, FIRST);
  await expect(rosterRow(page, FIRST)).toContainText('Waiting');

  // Its sessions list in a second tab: it follows without a reload.
  const sessions = await page.context().newPage();
  await sessions.goto('/sessions');
  await expect(sessions.getByRole('tab', { name: 'Live now (1)', exact: true })).toBeVisible();

  // Cancel in the dialog changes nothing.
  await button(page, 'Cancel session').click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this session?' });
  await expect(dialog).toContainText(
    'Students in the waiting room will see that this exam is closed. This can’t be undone.',
  );
  await expectNoA11yViolations(page, {
    label: 'cancel the session dialog',
    include: '[role="dialog"]',
  });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(button(page, 'Start exam')).toBeEnabled();
  await expect(rosterRow(page, FIRST)).toContainText('Waiting');

  await button(page, 'Cancel session').click();
  await dialog.getByRole('button', { name: 'Cancel session', exact: true }).click();
  await expect(dialog).toBeHidden();

  // The teacher sees the ended state: nothing to start, and no code to join with.
  await expect(page.getByRole('heading', { name: 'Exam ended' })).toBeVisible();
  await expect(button(page, 'Start exam')).toBeHidden();
  await expect(button(page, 'Cancel session')).toBeHidden();
  await expect(page.getByText(spaced(exam.code), { exact: true })).toBeHidden();
  if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);

  // The waiting room turns into the closed card, without the student doing anything.
  await expect(
    student.getByRole('heading', { level: 1, name: 'This exam is closed' }),
  ).toBeVisible();
  await expect(button(student, 'Join a different exam')).toBeVisible();
  await expect(student).toHaveURL(new RegExp(`/exam/${exam.code}/lobby$`));
  await expectNoSidewaysScroll(student);
  await expectNoA11yViolations(student, { label: 'student lobby, closed' });

  // The session has left Live now and is under Past.
  await expect(sessions.getByRole('tab', { name: 'Live now (0)', exact: true })).toBeVisible();
  await sessions.getByRole('tab', { name: 'Past', exact: true }).click();
  await expect(
    sessions
      .getByRole('region', { name: 'Sessions table' })
      .getByRole('row')
      .filter({ hasText: 'Hash tables quiz' }),
  ).toContainText('not started');

  await student.context().close();
});

const RUN_TEACHER = 'Khady Ndiaye';
const RUN_EXAM = 'Trees and cycles quiz';
const RUN_FIRST = 'Cheikh Sarr';
const RUN_SECOND = 'Awa Cissé';

/** The student's exam (features/exam): its timer, and the answer that saved. */
const studentTimer = (page: Page) => page.getByRole('timer', { name: 'Time left' });
const saveStatus = (page: Page) => page.getByRole('status').filter({ hasText: /^Saved$|Saving…/ });
const pausedOverlay = (page: Page) => page.getByRole('dialog', { name: 'Paused by your teacher' });
/** Every answer input of the question on screen (the two options of either question). */
const answerInputs = (page: Page) => page.locator('main input[type="radio"]');

/**
 * Answers the question on screen, whichever it is (the questions are shuffled), and waits
 * until it has saved. Answers the question and the option chosen.
 */
async function answerCurrent(page: Page): Promise<{ stem: string; option: string }> {
  const stem = await page.getByRole('heading', { level: 1 }).innerText();
  const option = stem.includes('no cycles') ? 'Tree' : 'True';
  await choose(page, option);
  await expect(saveStatus(page)).toHaveText('Saved');
  return { stem, option };
}

/** "14:52" as seconds. */
async function secondsLeft(page: Page): Promise<number> {
  const [minutes = NaN, seconds = NaN] = (await studentTimer(page).innerText())
    .trim()
    .split(':')
    .map(Number);
  return minutes * 60 + seconds;
}

/** Points for one answer of answerCurrent: 'True' is right, 'Tree' is wrong (the key is 'Stack'). */
const pointsFor = ({ option }: { option: string }) => (option === 'True' ? 1 : 0);

/** The done screen: the greeting and the score out of 2, which the server worked out. */
async function expectScore(page: Page, name: string, points: number) {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `Submitted. Well done, ${name}!`,
  );
  await expect(page.getByText(`${points} / 2 · ${points * 50}%`, { exact: true })).toBeAttached();
  await expectNoSidewaysScroll(page);
}

/** "N of M submitted" on the teacher's stat row. */
const submittedLine = (page: Page) => page.getByTestId('live-submitted');
const timeLeft = (page: Page) => page.getByTestId('live-time-left');
/** The "⋯" of a roster row (step 3.3). */
const rowMenu = (page: Page, name: string) =>
  page.getByRole('button', { name: `Actions for ${name}`, exact: true });
const anyRowMenu = (page: Page) => page.getByRole('button', { name: /^Actions for / });

test.describe('a full live run', () => {
  let exam: LiveExam;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    exam = await publishLiveExam(browser, RUN_TEACHER, RUN_EXAM);
  });

  test('start, pause, resume and end on three devices', async ({ page, browser }, testInfo) => {
    // A teacher and two phones, axe on five screens and a pause: slow on a busy machine.
    test.setTimeout(480_000);
    const { code } = exam;
    await signIn(page, exam.teacher);
    await page.goto(exam.livePath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(RUN_EXAM);

    const students = [
      await joinFromPhone(browser, code, RUN_FIRST),
      await joinFromPhone(browser, code, RUN_SECOND),
    ];
    await expect(rosterRow(page, RUN_FIRST)).toBeVisible({ timeout: ROW_TIMEOUT });
    await expect(rosterRow(page, RUN_SECOND)).toBeVisible({ timeout: ROW_TIMEOUT });

    // Start: both waiting rooms move to the exam; the teacher sees the Running state.
    await button(page, 'Start exam').click();
    for (const student of students) {
      await expect(student).toHaveURL(new RegExp(`/exam/${code}$`));
      await expect(studentTimer(student)).toBeVisible();
    }
    await expect(button(page, 'Start exam')).toBeHidden();
    await expect(lobbyRoster(page)).toBeHidden();
    await expect(runningRow(page, RUN_FIRST)).toContainText('Answering');
    await expect(runningRow(page, RUN_SECOND)).toContainText('Answering');
    await expect(timeLeft(page)).toHaveText(/^1[45]:\d{2}$/);
    await expect(submittedLine(page)).toHaveText('0 of 2 submitted');
    await expect(page.getByText('2 still working · 0 left the tab')).toBeVisible();
    await expect(button(page, 'Pause')).toBeVisible();
    await expect(button(page, 'End exam now')).toBeVisible();
    // Every student still working has a row menu, on phones too.
    await expect(rowMenu(page, RUN_FIRST)).toBeVisible();
    await expect(rowMenu(page, RUN_SECOND)).toBeVisible();
    // The join code and QR code are gone: nobody joins a running exam from the lobby screen.
    await expect(page.getByText(spaced(code), { exact: true })).toBeHidden();
    await expectNoA11yViolations(page, { label: 'live view, running' });
    if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);

    // Both students answer the question on screen.
    const answers = [];
    for (const student of students) answers.push(await answerCurrent(student));

    // Pause: the teacher's clock stops; each student sees the overlay and can't answer.
    await button(page, 'Pause').click();
    await expect(button(page, 'Resume')).toBeVisible();
    const pausedAt = Date.now();
    await expect(page.getByText('Paused', { exact: true })).toBeVisible();
    for (const student of students) {
      await expect(pausedOverlay(student)).toBeVisible();
      await expect(pausedOverlay(student)).toContainText(
        'Your timer is stopped. The exam continues when your teacher resumes it.',
      );
      await expect(pausedOverlay(student)).toBeFocused();
      await expect(answerInputs(student)).toHaveCount(2);
      for (const input of await answerInputs(student).all()) await expect(input).toBeDisabled();
    }
    const frozen = await timeLeft(page).innerText();
    const studentsFrozen = await Promise.all(students.map(secondsLeft));
    // More than a second goes by; a running clock would have moved.
    await page.waitForTimeout(2_200);
    await expect(timeLeft(page)).toHaveText(frozen);
    expect(await Promise.all(students.map(secondsLeft))).toEqual(studentsFrozen);

    const [first, second] = students;
    const [firstAnswer] = answers;
    if (!first || !second || !firstAnswer) throw new Error('no student');
    await expectNoA11yViolations(first, { label: 'student exam, paused' });
    // The students are on 390 px phones in both projects.
    await expectNoSidewaysScroll(first);
    await expectNoA11yViolations(page, { label: 'live view, paused' });
    if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);

    // Resume: the overlay goes away and the answers can change again.
    const pausedForMs = Date.now() - pausedAt;
    await button(page, 'Resume').click();
    const resumedAt = Date.now();
    await expect(button(page, 'Pause')).toBeVisible();
    await expect(page.getByText('Paused', { exact: true })).toBeHidden();
    for (const student of students) {
      await expect(pausedOverlay(student)).toBeHidden();
      for (const input of await answerInputs(student).all()) await expect(input).toBeEnabled();
    }
    // The teacher's clock runs again.
    await expect(timeLeft(page)).not.toHaveText(frozen, { timeout: 5_000 });
    // Both students go on from the time they had: the pause (axe ran in it) cost them nothing.
    expect(pausedForMs).toBeGreaterThan(2_000);
    for (const [index, student] of students.entries()) {
      const spent = (studentsFrozen[index] ?? NaN) - (await secondsLeft(student));
      const sinceResume = (Date.now() - resumedAt) / 1_000;
      expect(spent).toBeGreaterThanOrEqual(0);
      // Two seconds of room: rounding on both ends, and the resume reaching the phone.
      expect(spent).toBeLessThanOrEqual(sinceResume + 2);
    }

    // The second student answers the other question and submits; the first keeps working.
    await button(second, 'Next').click();
    await expect(second.getByText(/^Question 2 of 2/i)).toBeVisible();
    await answerCurrent(second);
    await button(second, 'Review and submit').click();
    const submit = second.getByRole('dialog', { name: 'Submit your exam?' });
    await expect(submit).toContainText('2 of 2 answered');
    await submit.getByRole('button', { name: 'Submit exam' }).click();
    await expect(second).toHaveURL(new RegExp(`/exam/${code}/done$`));
    await expect(submittedLine(page)).toHaveText('1 of 2 submitted');
    await expect(page.getByText('1 still working · 0 left the tab')).toBeVisible();
    await expect(runningRow(page, RUN_SECOND)).toContainText(/Submitted \d{2}:\d{2}/);
    await expect(runningRow(page, RUN_FIRST)).toContainText('Answering');
    await expect(first).toHaveURL(new RegExp(`/exam/${code}$`));
    await expect(studentTimer(first)).toBeVisible();

    // End exam now asks first; the dialog's own button ends it.
    await button(page, 'End exam now').click();
    const dialog = page.getByRole('dialog', { name: 'End the exam now?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'Everyone still working is submitted with the answers they’ve saved. This can’t be undone.',
    );
    await expectNoA11yViolations(page, {
      label: 'end the exam dialog',
      include: '[role="dialog"]',
    });
    await dialog.getByRole('button', { name: 'End exam now' }).click();
    await expect(dialog).toBeHidden();

    // Everyone is submitted and on the done screen; the teacher sees Exam ended.
    for (const student of students) {
      await expect(student).toHaveURL(new RegExp(`/exam/${code}/done$`));
    }
    // The first is graded on the one answer they saved, the second on both ('True' only).
    await expectScore(first, RUN_FIRST, pointsFor(firstAnswer));
    await expectScore(second, RUN_SECOND, 1);
    await expect(page.getByRole('heading', { name: 'Exam ended' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'See results' })).toBeVisible();
    await expect(button(page, 'Pause')).toBeHidden();
    await expect(button(page, 'End exam now')).toBeHidden();
    // The Joined column now reads the submit time (hidden on phones, still in the row).
    await expect(runningRow(page, RUN_FIRST)).toContainText(/Submitted \d{2}:\d{2}/);
    await expect(runningRow(page, RUN_SECOND)).toContainText(/Submitted \d{2}:\d{2}/);
    // Nothing left to continue: the row menus are gone.
    await expect(anyRowMenu(page)).toHaveCount(0);
    await expectNoA11yViolations(page, { label: 'live view, ended' });
    if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);

    for (const student of students) await student.context().close();
  });
});

const MOVE_TEACHER = 'Fatou Sow';
const MOVE_EXAM = 'Spanning trees check';
const MOVER = 'Ousmane Ba';
const LATE = 'Mariama Diop';

const LATE_RIBBON =
  'You joined late, so you have less time. The exam ends at the same time for everyone.';
const lateRibbon = (page: Page) => page.getByRole('status').filter({ hasText: LATE_RIBBON });
/** More than the 5 s a joiner can be behind the start and still count as on time. */
const LATE_BY_MS = 7_000;

/**
 * A student joins with the /j/ link after the start (or from a second device): the waiting
 * room sees the attempt and moves on to the exam.
 */
async function joinRunning(
  browser: Browser,
  code: string,
  name: string,
  options: Parameters<Browser['newContext']>[0] = {},
): Promise<Page> {
  const context = await browser.newContext({ ...options, baseURL: WEB_URL });
  const page = await context.newPage();
  await page.goto(`/j/${code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(name);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));
  await expect(studentTimer(page)).toBeVisible();
  return page;
}

test.describe('another device and late joining', () => {
  let exam: LiveExam;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    exam = await publishLiveExam(browser, MOVE_TEACHER, MOVE_EXAM);
  });

  test('a student moves from phone to laptop, and a late joiner has less time', async ({
    page,
    browser,
  }, testInfo) => {
    // A teacher, a phone, a laptop and a late phone, axe on four screens: slow on a busy machine.
    test.setTimeout(480_000);
    const { code } = exam;
    await signIn(page, exam.teacher);
    await page.goto(exam.livePath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(MOVE_EXAM);

    const phone = await joinFromPhone(browser, code, MOVER);
    await expect(rosterRow(page, MOVER)).toBeVisible({ timeout: ROW_TIMEOUT });
    await button(page, 'Start exam').click();
    const startedAt = Date.now();
    await expect(phone).toHaveURL(new RegExp(`/exam/${code}$`));
    await expect(studentTimer(phone)).toBeVisible();
    // In the waiting room at Start: the full time, no ribbon.
    await expect(lateRibbon(phone)).toBeHidden();
    const answer = await answerCurrent(phone);

    // Without the teacher's say-so, the same name on another device is refused.
    const early = await browser.newContext({ baseURL: WEB_URL });
    const earlyPage = await early.newPage();
    await earlyPage.goto(`/j/${code}`);
    await earlyPage.getByRole('textbox', { name: 'Your full name' }).fill(MOVER);
    await button(earlyPage, 'Join exam').click();
    await expect(
      earlyPage.getByText(
        'Someone with this name has already joined. Add your surname or an initial.',
      ),
    ).toBeVisible();
    await expect(phone.getByRole('heading', { name: 'This tab is closed' })).toBeHidden();
    await early.close();

    // The teacher opens the row menu and allows the move.
    await expect(runningRow(page, MOVER)).toContainText('Answering');
    await rowMenu(page, MOVER).click();
    const item = page.getByRole('menuitem', { name: 'Let them continue on another device' });
    await expect(item).toBeVisible();
    // Like the end dialog: the open menu hides the page behind from screen readers and traps
    // focus, so axe checks the menu itself.
    await expectNoA11yViolations(page, { label: 'live view, row menu', include: '[role="menu"]' });
    if (isPhoneProject(testInfo)) await expectNoSidewaysScroll(page);
    await item.click();
    await expect(
      page.getByText(
        new RegExp(`^${MOVER} can continue on another device until \\d{2}:\\d{2}\\.$`),
      ),
    ).toBeVisible();

    // A fresh laptop joins with the same name and code and lands in the exam, answer kept.
    const laptop = await joinRunning(browser, code, MOVER, devices['Desktop Chrome']);
    await expect(laptop.getByRole('heading', { level: 1 })).toHaveText(answer.stem);
    await expect(laptop.getByRole('radio', { name: answer.option })).toBeChecked();
    // Its time started at Start, not now: no ribbon.
    await expect(lateRibbon(laptop)).toBeHidden();

    // The phone's sockets are closed: it shows the closed tab.
    await expect(phone.getByRole('heading', { level: 1 })).toHaveText('This tab is closed');
    await expect(
      phone.getByText('You continued on another device. This tab is closed.'),
    ).toBeVisible();
    await expect(phone.getByRole('link', { name: 'Go to homepage' })).toBeVisible();
    await expectNoSidewaysScroll(phone);
    await expectNoA11yViolations(phone, { label: 'student exam, tab closed' });
    await expect(runningRow(page, MOVER)).toContainText('Answering');

    // A newcomer well after the start (allowLateJoin is on by default) is told about it.
    const elapsed = Date.now() - startedAt;
    if (elapsed < LATE_BY_MS) await page.waitForTimeout(LATE_BY_MS - elapsed);
    const late = await joinRunning(browser, code, LATE, devices['iPhone 14']);
    await expect(lateRibbon(late)).toBeVisible();
    await expectNoSidewaysScroll(late);
    await expectNoA11yViolations(late, { label: 'student exam, joined late' });
    await expect(runningRow(page, LATE)).toBeVisible({ timeout: ROW_TIMEOUT });

    for (const student of [phone, laptop, late]) await student.context().close();
  });
});

test('with late joining off, a student the teacher lets move still gets in by code and name', async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const exam = await publishLiveExam(browser, 'Coumba Thiam', 'Heaps check', {
    allowLateJoin: false,
  });
  const { code } = exam;
  await signIn(page, exam.teacher);
  await page.goto(exam.livePath);
  const phone = await joinFromPhone(browser, code, MOVER);
  await expect(rosterRow(page, MOVER)).toBeVisible();
  await button(page, 'Start exam').click();
  await expect(studentTimer(phone)).toBeVisible();
  const answer = await answerCurrent(phone);

  /** A device that has never joined types the code on /join. */
  const enterCode = async () => {
    const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
    const device = await context.newPage();
    await device.goto('/join');
    await device.getByRole('textbox', { name: 'Exam code' }).fill(spaced(code));
    await button(device, 'Next').click();
    return device;
  };
  const refused = (device: Page) =>
    device.getByRole('heading', { level: 1, name: 'This exam has already started' });

  // Before the teacher allows it, the code alone is refused.
  const early = await enterCode();
  await expect(refused(early)).toBeVisible();
  await early.context().close();

  await rowMenu(page, MOVER).click();
  await page.getByRole('menuitem', { name: 'Let them continue on another device' }).click();
  await expect(page.getByText(`${MOVER} can continue on another device until`)).toBeVisible();

  // Now the code opens the name step, but someone new is still refused by name.
  const newcomer = await enterCode();
  await newcomer.getByRole('textbox', { name: 'Your full name' }).fill(LATE);
  await button(newcomer, 'Join exam').click();
  await expect(refused(newcomer)).toBeVisible();
  await expectNoSidewaysScroll(newcomer);
  await newcomer.context().close();

  // The student's own name goes on with the exam, answer kept.
  const tablet = await enterCode();
  await tablet.getByRole('textbox', { name: 'Your full name' }).fill(MOVER);
  await button(tablet, 'Join exam').click();
  await expect(tablet).toHaveURL(new RegExp(`/exam/${code}$`));
  await expect(studentTimer(tablet)).toBeVisible();
  await expect(tablet.getByRole('heading', { level: 1 })).toHaveText(answer.stem);
  await expect(tablet.getByRole('radio', { name: answer.option })).toBeChecked();
  await expectNoSidewaysScroll(tablet);
  await expect(phone.getByRole('heading', { level: 1 })).toHaveText('This tab is closed');

  // The window is used up: the code is refused again.
  const after = await enterCode();
  await expect(refused(after)).toBeVisible();

  for (const student of [phone, tablet, after]) await student.context().close();
});
