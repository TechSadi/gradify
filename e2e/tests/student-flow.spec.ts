import {
  type BrowserContext,
  devices,
  expect,
  type Page,
  test,
  type WebSocketRoute,
} from '@playwright/test';
import { uniqueEmail, WEB_URL } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button } from './exams';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { resetJoinLimit, resetSignUpLimit } from './limits';
import { verificationCode } from './mailpit';
import { BLANK, buildAndPublishScheduledExam, EXAM, join, MCQ } from './student';

// Step 2.10: Phase 2 end to end (docs/ARCHITECTURE.md, Testing - End-to-end). A teacher signs
// up and publishes a scheduled exam; a student on a 390 px phone takes it, loses the network,
// refreshes, and the server submits it when the timer reaches zero. No clock tricks: the test
// waits out the two-minute limit. Copy from apps/web/src/features/exam/messages.ts.

const TEACHER = 'Aminata Faye';
const STUDENT = 'Ibrahima Kane';
const TRUE_FALSE = 'A tree is a graph.';

const timer = (page: Page) => page.getByRole('timer', { name: 'Time left' });
const saveStatus = (page: Page) =>
  page.getByRole('status').filter({ hasText: /Saved|Saving…|Offline/ });
const stemHeading = (page: Page) => page.getByRole('heading', { level: 1 });
const progress = (page: Page) => page.getByRole('progressbar', { name: 'Questions answered' });

/**
 * Takes the student's network away and gives it back. setOffline alone stops HTTP but leaves
 * an open WebSocket talking, so the exam's socket goes through a route that drops it, and
 * refuses new ones, while offline.
 */
async function networkSwitch(context: BrowserContext) {
  let offline = false;
  const open = new Map<WebSocketRoute, WebSocketRoute>();
  await context.routeWebSocket(/\/socket\.io\//, (ws) => {
    if (offline) {
      // A close sent straight from the handler can get lost before the page's socket is set
      // up, and then Socket.IO waits out its 20 s connect timeout.
      setTimeout(() => void ws.close({ code: 1001, reason: 'offline' }), 250);
      return;
    }
    const server = ws.connectToServer();
    open.set(ws, server);
    // With onClose handlers, each side's close is passed on by hand.
    ws.onClose(() => {
      open.delete(ws);
      void server.close();
    });
    server.onClose(() => {
      open.delete(ws);
      void ws.close();
    });
  });
  return {
    async goOffline() {
      offline = true;
      await context.setOffline(true);
      const sockets = [...open];
      open.clear();
      await Promise.all(sockets.flatMap(([ws, server]) => [ws.close(), server.close()]));
    },
    async goOnline() {
      offline = false;
      await context.setOffline(false);
    },
  };
}

/** Answers the question on screen, whichever it is: the questions are shuffled. */
async function answerCurrent(page: Page) {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out')) {
    await page.locator('label').filter({ hasText: 'Queue' }).click();
  } else if (stem.includes('tree')) {
    await page.locator('label').filter({ hasText: 'True' }).click();
  } else {
    await page.getByRole('textbox', { name: 'Your answer' }).fill('log n');
  }
}

/** The answer on screen is the one answerCurrent gave. */
async function expectAnswered(page: Page) {
  const stem = await stemHeading(page).innerText();
  if (stem.includes('first in, first out')) {
    await expect(page.getByRole('radio', { name: 'Queue' })).toBeChecked();
  } else if (stem.includes('tree')) {
    await expect(page.getByRole('radio', { name: 'True' })).toBeChecked();
  } else {
    await expect(page.getByRole('textbox', { name: 'Your answer' })).toHaveValue('log n');
  }
}

test('a teacher signs up and publishes; a student answers, goes offline, refreshes and is auto-submitted at zero', async ({
  browser,
}, testInfo) => {
  test.skip(!isPhoneProject(testInfo), 'WebKit 390 px only');
  // Sign-up, building, publishing, then a two-minute exam waited out in real time.
  test.setTimeout(360_000);

  // The teacher signs up through the form and verifies with the code from Mailpit.
  const teacherContext = await browser.newContext({ baseURL: WEB_URL });
  const teacher = await teacherContext.newPage();
  const email = uniqueEmail('flow');
  resetSignUpLimit();
  await teacher.goto('/signup');
  await expect(teacher.getByRole('button', { name: 'Create account' })).toBeEnabled();
  await teacher.getByLabel('Full name').fill(TEACHER);
  await teacher.getByLabel('Work or school email').fill(email);
  await teacher.getByLabel('Password', { exact: true }).fill('a long passphrase for e2e');
  await teacher.getByRole('checkbox').check();
  await teacher.getByRole('button', { name: 'Create account' }).click();
  await expect(teacher).toHaveURL('/verify-email');
  await expect(teacher.getByRole('button', { name: 'Verify email' })).toBeEnabled();
  await teacher.getByRole('textbox', { name: 'Digit 1 of 6' }).click();
  await teacher.keyboard.type(await verificationCode(teacher.request, email));
  await teacher.getByRole('button', { name: 'Verify email' }).click();
  await expect(teacher.getByRole('heading', { name: "You're verified" })).toBeVisible();
  await teacher.getByRole('link', { name: 'Create my first exam' }).click();
  await expect(teacher).toHaveURL('/exams/new');

  // Three questions, a two-minute limit, Scheduled. Two, not the one-minute minimum, so the
  // reconnect below (up to ~15 s of backoff, plus connecting) can't run into zero.
  const code = await buildAndPublishScheduledExam(teacher, 2);
  await teacherContext.close();

  // The student, on the 390 px phone, in a browser of their own.
  const studentContext = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  const network = await networkSwitch(studentContext);
  const page = await studentContext.newPage();
  resetJoinLimit();
  await join(page, code, STUDENT);
  await expect(stemHeading(page)).toHaveText(EXAM);
  await expect(page.getByText(/^Time limit: 2 min · closes (at|on) /)).toBeVisible();
  await button(page, 'Start exam').click();
  await expect(timer(page)).toHaveText(/^(2:00|1:[0-5]\d)$/);
  await expect(saveStatus(page)).toHaveText('Saved');

  // Two answers reach the server.
  await answerCurrent(page);
  await expect(saveStatus(page)).toHaveText('Saved');
  await button(page, 'Next').click();
  await answerCurrent(page);
  await expect(saveStatus(page)).toHaveText('Saved');
  await button(page, 'Next').click();

  // Offline: the third answer waits on the device and the header says so.
  await network.goOffline();
  await answerCurrent(page);
  await expect(saveStatus(page)).toContainText('Offline · answers saved on this device', {
    timeout: 15_000,
  });
  await expect(saveStatus(page).getByText('Offline', { exact: true })).toBeVisible();
  await expect(progress(page)).toHaveAttribute('aria-valuenow', '3');
  await expectNoSidewaysScroll(page);

  // Back online, the waiting answer goes to the server.
  await network.goOnline();
  // Socket.IO's backoff is up to 10 s (lib/socket.ts, ARCHITECTURE.md) with ±50 % jitter.
  await expect(saveStatus(page)).toHaveText('Saved', { timeout: 30_000 });

  // A refresh keeps all three answers and the running timer.
  await page.reload();
  await expect(button(page, 'Question 1, answered')).toBeVisible();
  await expect(button(page, 'Question 2, answered')).toBeVisible();
  await expect(button(page, 'Question 3, answered')).toBeVisible();
  await expect(progress(page)).toHaveAttribute('aria-valuenow', '3');
  await expectAnswered(page);
  const before = await timer(page).innerText();
  expect(before, 'the timer carries on after a refresh, it does not restart').toMatch(
    /^(1:[0-5]\d|0:[0-5]\d)$/,
  );
  await expect(timer(page)).not.toHaveText(before);
  await button(page, 'Question 1, answered').click();
  await expectAnswered(page);
  await button(page, 'Question 2, answered').click();
  await expectAnswered(page);
  await expectNoSidewaysScroll(page);

  // Zero: the exam is submitted without the student, who sees the score and nothing else.
  // Up to two minutes left, plus the server's grace if the tab's own submit doesn't get there.
  await expect(page).toHaveURL(new RegExp(`/exam/${code}/done$`), { timeout: 150_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Time’s up');
  await expect(
    page.getByText('Your answers were submitted automatically when the timer reached zero.'),
  ).toBeVisible();
  // The time's-up sentence takes the place of the exam and teacher line (DESIGN-NOTES 4.6).
  await expect(page.getByText(`${EXAM} · ${TEACHER}`)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
  // 'Queue' is wrong (the key is 'Stack'); the other two are right.
  await expect(page.getByText('2 / 3 · 67%', { exact: true })).toBeAttached();
  await expect(page.getByText('/ 3', { exact: true })).toBeVisible();
  await expect(page.getByText('67%', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      'Some answers were not saved because the connection was lost after time ran out.',
    ),
  ).toHaveCount(0);

  // No question, option, accepted answer or key reaches the page, not even hidden.
  const text = await page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll('script, style, template').forEach((node) => node.remove());
    return body.textContent ?? '';
  });
  for (const secret of [MCQ, BLANK, TRUE_FALSE, 'Queue', 'Stack', 'log n']) {
    expect(text).not.toContain(secret);
  }
  await expectNoSidewaysScroll(page);
  await expectNoA11yViolations(page, { label: 'the time’s up result' });
  await studentContext.close();
});
