import { expect, type Page } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button, choose, publishedCard, readCode } from './exams';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { joinFromPhone, publishLiveExam, spaced } from './live';
import { resetJoinLimit } from './limits';
import { buildAndPublishScheduledExam, EXAM as SCHEDULED_EXAM, localDateTime } from './student';
import { test } from './test';

// Step 3.4: /sessions with its Live now / Upcoming / Past tabs, the LIVE NOW banners, the
// sessions table and Run again (DESIGN-NOTES 2.2 row 14), and the dashboard's LIVE NOW banner
// (row 8). Sessions move between tabs without a reload: sessions:changed to the teacher's room
// (docs/SOCKET-EVENTS.md) and a one-shot timer at the next window boundary. Copy from
// apps/web/src/features/sessions/messages.ts.

const TEACHER = 'Ndeye Fall';
const EXAM = 'Shortest paths quiz';
const STUDENT = 'Babacar Gueye';

// Lookups and joins share 10 a minute per IP, and every test runs from this computer.
test.beforeEach(() => resetJoinLimit());

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const banners = (page: Page) => page.getByRole('list', { name: 'Live sessions' });
const table = (page: Page) => page.getByRole('region', { name: 'Sessions table' });
const sessionRows = (page: Page, text: string) =>
  table(page).getByRole('row').filter({ hasText: text });
const dashboardTimer = (page: Page) => page.getByTestId('banner-time-left');

/** The page and, on the desktop project, every width in CLAUDE.md's UI rules. */
async function fitsEveryWidth(page: Page, what: string, isPhone: boolean) {
  await test.step(`${what} on this project`, () => expectNoSidewaysScroll(page));
  if (isPhone) return;
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await test.step(`${what} at ${width} px`, () => expectNoSidewaysScroll(page));
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

test('a live session moves from Live now to Past as it starts and ends, then runs again', async ({
  browser,
  page,
}, testInfo) => {
  // A teacher on three pages, a phone, and axe on five screens: slow on a busy machine.
  test.setTimeout(480_000);
  const isPhone = isPhoneProject(testInfo);
  const exam = await publishLiveExam(browser, TEACHER, EXAM);
  await signIn(page, exam.teacher);

  // The dashboard's banner, in the lobby: no timer yet.
  await page.goto('/dashboard');
  const dashboardBanner = banners(page).getByRole('listitem');
  await expect(dashboardBanner).toHaveCount(1);
  await expect(dashboardBanner).toContainText('LIVE NOW');
  await expect(dashboardBanner).toContainText(EXAM);
  await expect(dashboardBanner).toContainText(
    `Join code ${spaced(exam.code)} · 0 joined · 0 submitted`,
  );
  await expect(dashboardBanner.getByRole('link')).toHaveAttribute('href', exam.livePath);
  await expect(dashboardBanner).toContainText('Open live view');
  await expect(dashboardTimer(page)).toBeHidden();
  await expectNoA11yViolations(page, { label: 'dashboard, live banner' });
  await fitsEveryWidth(page, 'dashboard with a banner', isPhone);

  // /sessions opens on Live now: something is live.
  await page.goto('/sessions');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live and scheduled sessions');
  await expect(tab(page, 'Live now (1)')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Upcoming (0)')).toBeVisible();
  await expect(tab(page, 'Past')).toBeVisible();
  const banner = banners(page).getByRole('listitem');
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText('LIVE NOW');
  await expect(banner).toContainText(`Code ${spaced(exam.code)} · 0 joined · 0 submitted`);
  await expect(banner).toContainText('Open live view →');
  const row = sessionRows(page, EXAM);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Live');
  await expect(row).toContainText('Not started yet');
  await expect(row).toContainText(spaced(exam.code));
  await expect(row).toContainText('0 joined');
  await expect(row.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(row.getByRole('link', { name: 'Open live view' })).toHaveAttribute(
    'href',
    exam.livePath,
  );
  await expectNoA11yViolations(page, { label: 'sessions, live now' });
  await fitsEveryWidth(page, 'sessions, live now', isPhone);

  // The same teacher's dashboard in a second tab, and the live view in a third.
  const dashboard = await page.context().newPage();
  await dashboard.goto('/dashboard');
  await expect(banners(dashboard).getByRole('listitem')).toHaveCount(1);
  const live = await page.context().newPage();
  await live.goto(exam.livePath);
  await expect(live.getByRole('heading', { level: 1 })).toHaveText(EXAM);

  const student = await joinFromPhone(browser, exam.code, STUDENT);
  await expect(live.getByRole('table', { name: 'Joined so far' })).toContainText(STUDENT);

  // Start: the row and the banners follow, without a reload.
  await button(live, 'Start exam').click();
  await expect(student).toHaveURL(new RegExp(`/exam/${exam.code}$`));
  await expect(row).toContainText(/Today, started \d{2}:\d{2}/);
  await expect(row).toContainText('1 joined');
  await expect(banner).toContainText(
    new RegExp(`Code ${spaced(exam.code)} · 1 joined · 0 submitted · started \\d{2}:\\d{2}`),
  );
  await expect(dashboardTimer(dashboard)).toHaveText(/^1[45]:\d{2}$/);
  await expect(banners(dashboard)).toContainText(
    `Join code ${spaced(exam.code)} · 1 joined · 0 submitted`,
  );

  // End: Live now empties, the dashboard banner goes, and the session is under Past.
  await button(live, 'End exam now').click();
  const dialog = live.getByRole('dialog', { name: 'End the exam now?' });
  await dialog.getByRole('button', { name: 'End exam now' }).click();
  await expect(live.getByRole('heading', { name: 'Exam ended' })).toBeVisible();

  await expect(tab(page, 'Live now (0)')).toHaveAttribute('aria-selected', 'true');
  await expect(banners(page)).toBeHidden();
  await expect(page.getByText('Nothing live right now')).toBeVisible();
  await expect(
    page.getByText('Publish an exam as a live session and it shows up here.'),
  ).toBeVisible();
  await expect(banners(dashboard)).toBeHidden();
  await dashboard.close();

  await tab(page, 'Past').click();
  await expect(page).toHaveURL(/\/sessions\?tab=past$/);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(/\d{1,2} \w{3}, \d{2}:\d{2}/);
  await expect(row).toContainText('—');
  await expect(row).not.toContainText(spaced(exam.code));
  await expect(row).toContainText('1 submitted');
  await expect(row.getByRole('button', { name: 'Copy link' })).toBeHidden();
  await expect(row.getByRole('link', { name: 'View results' })).toBeVisible();
  await expectNoA11yViolations(page, { label: 'sessions, past' });
  await fitsEveryWidth(page, 'sessions, past', isPhone);

  // Run again: a new lobby with a new code, and its live view opens.
  await row.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByText(/^New session ready\. Code \d{3} \d{3}\.$/)).toBeVisible();
  await expect(page).toHaveURL(/\/sessions\/[^/]+\/live$/);
  expect(new URL(page.url()).pathname).not.toBe(exam.livePath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);
  await expect(button(page, 'Start exam')).toBeEnabled();
  const newCode = page.getByText(/^\d{3} \d{3}$/).first();
  await expect(newCode).toBeVisible();
  expect(await newCode.innerText()).not.toBe(spaced(exam.code));

  // Back on /sessions: the new lobby is live; the old run stays under Past.
  await page.goto('/sessions');
  await expect(tab(page, 'Live now (1)')).toHaveAttribute('aria-selected', 'true');
  await expect(sessionRows(page, EXAM)).toContainText('Not started yet');

  await student.context().close();
  await live.close();
});

test('a scheduled session is live while its window is open, and upcoming until it opens', async ({
  page,
  request,
}, testInfo) => {
  // Up to a minute and a half before the second window opens.
  test.setTimeout(480_000);
  const isPhone = isPhoneProject(testInfo);
  await signIn(page, await createTeacher(request, 'Mamadou Ndiaye'));
  // Open from an hour ago to three hours from now.
  const openCode = await buildAndPublishScheduledExam(page, 30);
  const publishUrl = page.url();

  await page.goto('/sessions');
  await expect(tab(page, 'Live now (1)')).toHaveAttribute('aria-selected', 'true');
  const banner = banners(page).getByRole('listitem');
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText(SCHEDULED_EXAM);
  await expect(banner).toContainText(
    new RegExp(`Code ${spaced(openCode)} · 0 joined · 0 submitted · open until .*\\d{2}:\\d{2}`),
  );
  const openRow = sessionRows(page, spaced(openCode));
  await expect(openRow).toContainText('Scheduled');
  await expect(openRow).toContainText(/Open until .*\d{2}:\d{2}/);
  await expect(openRow).toContainText('0 joined');
  await expect(openRow.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expectNoA11yViolations(page, { label: 'sessions, open window' });
  await fitsEveryWidth(page, 'sessions, open window', isPhone);

  // The same exam again, on a window that opens at the next whole minute at least 40 s away.
  const opens = new Date(Math.ceil((Date.now() + 40_000) / 60_000) * 60_000);
  await page.goto(publishUrl);
  await choose(page, 'Scheduled (homework or exam window)');
  await page.getByLabel('Opens').fill(localDateTime(opens));
  await page.getByLabel('Closes').fill(localDateTime(new Date(opens.getTime() + 2 * 60 * 60_000)));
  await button(page, 'Publish exam').click();
  await expect(publishedCard(page)).toBeFocused();
  const laterCode = await readCode(page);
  expect(laterCode).not.toBe(openCode);

  await page.goto('/sessions?tab=upcoming');
  await expect(tab(page, 'Upcoming (1)')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Live now (1)')).toBeVisible();
  const laterRow = sessionRows(page, spaced(laterCode));
  await expect(laterRow).toContainText('Scheduled');
  await expect(laterRow).toContainText(/\d{2}:\d{2} to .*\d{2}:\d{2}/);
  await expect(laterRow).toContainText(/Up to \d+/);
  await expect(laterRow.getByRole('link', { name: 'Open live view' })).toBeVisible();
  await expectNoA11yViolations(page, { label: 'sessions, upcoming' });
  if (isPhone) await expectNoSidewaysScroll(page);

  // The window opens: the row moves to Live now on its own.
  const untilOpen = opens.getTime() - Date.now();
  await expect(tab(page, 'Upcoming (0)')).toBeVisible({ timeout: untilOpen + 20_000 });
  await expect(tab(page, 'Live now (2)')).toBeVisible();
  await expect(page.getByText('No upcoming sessions')).toBeVisible();
  await tab(page, 'Live now (2)').click();
  await expect(page).toHaveURL(/\/sessions\?tab=live$/);
  await expect(banners(page).getByRole('listitem')).toHaveCount(2);
  await expect(sessionRows(page, spaced(laterCode))).toContainText(/Open until .*\d{2}:\d{2}/);
});
