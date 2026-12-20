import { type Browser, devices, expect, type Page, test } from '@playwright/test';
import { createTeacher, signIn, WEB_URL } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { buildExam, button, choose, publishedCard, readCode } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';

// Step 3.1: the live classroom in its Lobby state (DESIGN-NOTES 2.2 row 15 and 4.7) and the
// student waiting room (docs/SOCKET-EVENTS.md, live:watch, roster:update and lobby:count).
// Copy from apps/web/src/features/live/messages.ts and features/join/messages.ts.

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

/** "482913" as the teacher's screen shows it: "482 913". */
const spaced = (value: string) => `${value.slice(0, 3)} ${value.slice(3)}`;

let teacher: Awaited<ReturnType<typeof createTeacher>>;
let code: string;
let livePath: string;

// A teacher publishes one live exam per project; the tests watch its live view.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ baseURL: WEB_URL });
  const page = await context.newPage();
  teacher = await createTeacher(context.request, TEACHER);
  await signIn(page, teacher);
  await buildExam(page, EXAM, 'Which graph has no cycles?', 'Tree');
  await page.getByRole('link', { name: 'Publish', exact: true }).click();
  await choose(page, 'Live in class');
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toContainText('Students can join now');
  code = await readCode(page);

  // The exam's card links to its live view; the session id is only in that link.
  await page.goto('/exams');
  const href = await page
    .getByRole('link', { name: 'Open live view' })
    .first()
    .getAttribute('href');
  expect(href).toMatch(/^\/sessions\/[^/]+\/live$/);
  livePath = href ?? '';
  await context.close();
});

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

const roster = (page: Page) => page.getByRole('table', { name: 'Joined so far' });
const rosterRow = (page: Page, name: string) => roster(page).getByRole('row', { name });
const joinedCount = (page: Page) =>
  page.locator('p[aria-live]').filter({ hasText: /students? joined/ });
const waitingCount = (page: Page) => page.getByText(/^\d+ students? waiting$/);

/** A student on their own phone joins with the /j/ link and lands in the waiting room. */
async function joinFromPhone(browser: Browser, name: string): Promise<Page> {
  const context = await browser.newContext({ ...devices['iPhone 14'], baseURL: WEB_URL });
  const page = await context.newPage();
  await page.goto(`/j/${code}`);
  await page.getByRole('textbox', { name: 'Your full name' }).fill(name);
  await button(page, 'Join exam').click();
  await expect(page).toHaveURL(new RegExp(`/exam/${code}/lobby$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`You’re in, ${name}`);
  return page;
}

test('students who join show up on the live view within a second', async ({
  page,
  browser,
}, testInfo) => {
  // Two extra browsers, axe on two pages and the 10 s grace: slow on a busy machine.
  test.setTimeout(240_000);
  await signIn(page, teacher);
  await page.goto(livePath);

  // Lobby state, before anyone joins.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);
  await expect(page.getByText('2 questions · 15 min · Live classroom')).toBeVisible();
  await expect(button(page, 'Start exam')).toBeDisabled();
  await expect(page.getByText(spaced(code), { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code to join' })).toBeVisible();
  await expect(page.getByText('No students have joined yet.')).toBeVisible();
  await expect(joinedCount(page)).toHaveText('0 students joined');
  await expectNoSidewaysScroll(page);
  await expectNoA11yViolations(page, { label: 'live view, empty' });

  // Two phones join; each row appears on the teacher's screen within a second.
  const first = await joinFromPhone(browser, FIRST);
  await expect(rosterRow(page, FIRST)).toBeVisible({ timeout: ROW_TIMEOUT });
  await expect(rosterRow(page, FIRST)).toContainText('Waiting');
  await expect(joinedCount(page)).toHaveText('1 student joined');

  const second = await joinFromPhone(browser, SECOND);
  await expect(rosterRow(page, SECOND)).toBeVisible({ timeout: ROW_TIMEOUT });
  await expect(rosterRow(page, SECOND)).toContainText('Waiting');
  await expect(joinedCount(page)).toHaveText('2 students joined');
  await expect(page.getByText('No students have joined yet.')).toBeHidden();

  // Both waiting rooms count the connected students.
  await expect(waitingCount(first)).toHaveText('2 students waiting', { timeout: COUNT_TIMEOUT });
  await expect(waitingCount(second)).toHaveText('2 students waiting', { timeout: COUNT_TIMEOUT });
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

  await first.context().close();
});

test('another teacher can’t open the live view', async ({ page, request }) => {
  await signIn(page, await createTeacher(request, 'Rokhaya Mbaye'));
  await page.goto(livePath);
  await expect(page.getByRole('heading', { name: 'We couldn’t find that.' })).toBeVisible();
  await expect(
    page.getByText('This session doesn’t exist, or it belongs to another teacher.'),
  ).toBeVisible();
  await expect(page.getByText(spaced(code), { exact: true })).toBeHidden();
  await expect(roster(page)).toBeHidden();
  await expectNoSidewaysScroll(page);
});
