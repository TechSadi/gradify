import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { signIn, WEB_URL } from './accounts';
import { expectNoA11yViolations, waitForAnimations } from './a11y';
import { button, choose } from './exams';
import { exportExcel, exportPdf, readPdfText } from './exports';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { resetJoinLimit } from './limits';
import { joinFromPhone, type LiveExam, publishLiveExam, spaced } from './live';
import { test } from './test';

// Step 5.3: /sessions/[sessionId]/submissions (DESIGN-NOTES 2.2 row 17 and 4.8; mockup
// tpl-Submission / tpl-SubmissionMobile). Copy from apps/web/src/features/submissions/messages.ts.
// ?student=<participantId> opens the "Student details" pop-up straight from the address; it
// reads GET /api/sessions/:id/participants/:pid (docs/ARCHITECTURE.md). Nobody here leaves the
// exam, so every student has no monitoring flags and an empty timeline: monitoring.spec.ts covers
// a flagged student in this list, its filters and the pop-up's timeline, and unit and integration
// tests the other events, another device and monitoring that was off.

const TEACHER = 'Mame Diarra Ba';
const EXAM = 'Binary search trees check';
/** Submits with both answers right. */
const FINISHER = 'Lamine Gueye';
/** Still answering when the teacher ends the exam: submitted then with nothing answered. */
const STAYER = 'Coumba Diop';

const sessionIdOf = (livePath: string) => livePath.split('/')[2] ?? '';
const resultsPathOf = (livePath: string) => `/sessions/${sessionIdOf(livePath)}/results`;
const submissionsPathOf = (livePath: string) => `/sessions/${sessionIdOf(livePath)}/submissions`;

const list = (page: Page) => page.getByRole('table', { name: 'Students', exact: true });
/** A student's row: the one holding the button named after them. */
const row = (page: Page, name: string) =>
  list(page)
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
/** Every student row, without the header row. */
const studentRows = (page: Page) =>
  list(page)
    .getByRole('row')
    .filter({ hasNot: page.getByRole('columnheader') });
const rowMenu = (page: Page, name: string) =>
  page.getByRole('button', { name: `Actions for ${name}`, exact: true });
const filter = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Filter students' }).getByRole('tab', { name, exact: true });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search students' });
const footer = (page: Page) => page.getByText(/^Showing \d+ of \d+ students? · /);
const details = (page: Page) => page.getByRole('dialog', { name: 'Student details' });
/** A row of the pop-up's list: the value after its label. */
const field = (dialog: Locator, label: string) =>
  dialog
    .locator('dt', { hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]');
const marks = (dialog: Locator) =>
  dialog.getByText('Marks', { exact: true }).locator('xpath=following-sibling::span[1]');
const studentParam = (page: Page) => new URL(page.url()).searchParams.get('student');

/** Answers both questions of publishLiveExam's exam right (the order is shuffled) and submits. */
async function answerRightAndSubmit(student: Page) {
  for (const index of [0, 1]) {
    const stem = await student.getByRole('heading', { level: 1 }).innerText();
    await choose(student, stem.includes('no cycles') ? 'Stack' : 'True');
    await expect(student.getByRole('status').filter({ hasText: /^Saved$|Saving…/ })).toHaveText(
      'Saved',
    );
    if (index === 0) {
      await button(student, 'Next').click();
      await expect(student.getByText(/^Question 2 of 2/i)).toBeVisible();
    }
  }
  await button(student, 'Review and submit').click();
  const dialog = student.getByRole('dialog', { name: 'Submit your exam?' });
  await dialog.getByRole('button', { name: 'Submit exam' }).click();
  await expect(student).toHaveURL(/\/done$/);
}

test.describe('student submissions', () => {
  let exam: LiveExam;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    exam = await publishLiveExam(browser, TEACHER, EXAM);
  });

  test.beforeEach(() => resetJoinLimit());

  test('lists the students, filters them, and opens a student’s details from the address', async ({
    page,
    browser,
  }, testInfo) => {
    // A teacher on three pages and two phones, axe on two screens: slow on a busy machine.
    test.setTimeout(480_000);
    const isPhone = isPhoneProject(testInfo);
    const { code } = exam;
    const submissionsPath = submissionsPathOf(exam.livePath);
    await signIn(page, exam.teacher);
    await page.goto(exam.livePath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);

    const finisher = await joinFromPhone(browser, code, FINISHER);
    const stayer = await joinFromPhone(browser, code, STAYER);
    await expect(page.getByText('2 students joined')).toBeVisible();
    await button(page, 'Start exam').click();
    for (const student of [finisher, stayer]) {
      await expect(student).toHaveURL(new RegExp(`/exam/${code}$`));
    }
    await answerRightAndSubmit(finisher);

    // While the exam runs, a student who hasn't submitted has the row menu (DESIGN-NOTES 4.7).
    const subs = await page.context().newPage();
    await subs.goto(submissionsPath);
    await expect(subs.getByRole('heading', { level: 1 })).toHaveText('Student submissions');
    await expect(row(subs, FINISHER)).toContainText('2 / 2');
    await expect(rowMenu(subs, STAYER)).toBeVisible();
    await expect(rowMenu(subs, FINISHER)).toBeHidden();
    await rowMenu(subs, STAYER).click();
    const item = subs.getByRole('menuitem', { name: 'Let them continue on another device' });
    await expect(item).toBeVisible();
    await expectNoA11yViolations(subs, {
      label: 'submissions, row menu',
      include: '[role="menu"]',
    });
    await item.click();
    await expect(
      subs.getByText(
        new RegExp(`^${STAYER} can continue on another device until \\d{2}:\\d{2}\\.$`),
      ),
    ).toBeVisible();

    // The teacher ends the exam: the second student is submitted with nothing answered.
    await button(page, 'End exam now').click();
    await page
      .getByRole('dialog', { name: 'End the exam now?' })
      .getByRole('button', { name: 'End exam now' })
      .click();
    await expect(stayer).toHaveURL(new RegExp(`/exam/${code}/done$`));
    for (const student of [finisher, stayer]) await student.context().close();

    // Results links to the submissions.
    await subs.goto(resultsPathOf(exam.livePath));
    await expect(subs.getByRole('heading', { level: 1 })).toHaveText(EXAM);
    await subs.getByRole('link', { name: 'Student submissions', exact: true }).click();
    await expect(subs).toHaveURL(submissionsPath);
    await expect(subs.getByRole('heading', { level: 1 })).toHaveText('Student submissions');
    const breadcrumb = subs.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(breadcrumb.getByRole('link', { name: 'Analytics' })).toHaveAttribute(
      'href',
      '/analytics',
    );
    await expect(breadcrumb.getByRole('link', { name: EXAM })).toHaveAttribute(
      'href',
      resultsPathOf(exam.livePath),
    );
    // Step 5.4: Export Excel downloads the workbook. Step 5.5: Export PDF downloads the
    // results report, with the exam and its students.
    await exportExcel(subs);
    const pdf = (await readPdfText(await exportPdf(subs), testInfo)).replace(/\s+/g, ' ');
    for (const text of [EXAM, FINISHER, STAYER]) expect(pdf).toContain(text);
    await expectNoSidewaysScroll(subs);

    // Ranked: the finisher first. Nobody was flagged. The session has ended: no row menus.
    await expect(studentRows(subs)).toHaveCount(2);
    await expect(studentRows(subs).nth(0)).toContainText(FINISHER);
    await expect(studentRows(subs).nth(1)).toContainText(STAYER);
    await expect(row(subs, FINISHER)).toContainText('2 / 2');
    await expect(row(subs, STAYER)).toContainText('0 / 2');
    for (const name of [FINISHER, STAYER]) {
      await expect(row(subs, name)).toContainText('None');
      await expect(rowMenu(subs, name)).toBeHidden();
      // "View details ›" from 768 px only, as in the mockup.
      await expect(row(subs, name).getByText('View details')).toBeVisible({ visible: !isPhone });
    }
    await expect(footer(subs)).toHaveText(
      'Showing 2 of 2 students · click a student to see details',
    );
    await expectNoSidewaysScroll(subs);
    await expectNoA11yViolations(subs, { label: 'submissions' });

    // Filters and search.
    await expect(filter(subs, 'All students (2)')).toHaveAttribute('aria-selected', 'true');
    await filter(subs, 'Flagged (0)').click();
    await expect(studentRows(subs)).toHaveCount(0);
    await expect(subs.getByText('No students match these filters.')).toBeVisible();
    await expect(footer(subs)).toHaveText(
      'Showing 0 of 2 students · click a student to see details',
    );
    await filter(subs, 'No flags').click();
    await expect(studentRows(subs)).toHaveCount(2);
    await search(subs).fill('coumba');
    await expect(studentRows(subs)).toHaveCount(1);
    await expect(row(subs, STAYER)).toBeVisible();
    await expect(footer(subs)).toHaveText(
      'Showing 1 of 2 students · click a student to see details',
    );
    await search(subs).fill('');
    await filter(subs, 'All students (2)').click();
    await expect(studentRows(subs)).toHaveCount(2);

    // A row opens the pop-up and puts the student in the address; Esc takes it out again.
    await subs.getByRole('button', { name: FINISHER, exact: true }).click();
    await expect(details(subs)).toBeVisible();
    await expect(subs).toHaveURL(/\?student=[0-9a-f-]{36}$/);
    const finisherId = studentParam(subs);
    await expect(details(subs)).toContainText(FINISHER);
    await subs.keyboard.press('Escape');
    await expect(details(subs)).toBeHidden();
    await expect(subs).toHaveURL(submissionsPath);

    // The same address in a fresh page opens the pop-up on load.
    const direct = await page.context().newPage();
    await direct.goto(`${submissionsPath}?student=${finisherId}`);
    const dialog = details(direct);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(FINISHER, { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(`Guest · joined with code ${spaced(code)}`, { exact: true }),
    ).toBeVisible();
    await expect(marks(dialog)).toHaveText('2 / 2 · 100%');
    await expect(field(dialog, 'Started')).toHaveText(/^\d{2}:\d{2}$/);
    await expect(field(dialog, 'Submitted')).toHaveText(/^\d{2}:\d{2}$/);
    await expect(field(dialog, 'Time taken')).toHaveText(/^(\d+ min \d{2} s|\d+ s)$/);
    await expect(field(dialog, 'How it ended')).toHaveText('Submitted');
    await expect(field(dialog, 'Rank')).toHaveText('1 of 2');
    await expect(dialog.getByRole('heading', { name: 'Monitoring flags (0)' })).toBeVisible();
    await expect(
      dialog.getByText('No monitoring events. Stayed in the exam the whole time.', {
        exact: true,
      }),
    ).toBeVisible();
    // The list behind it loads too, with the student's row marked. The modal hides the page
    // from the accessibility tree, so the row is found by its attribute, not its role.
    await expect(direct.locator('[role="row"][data-selected="true"]')).toContainText(FINISHER);
    await expectNoSidewaysScroll(direct);
    await expectNoA11yViolations(direct, { label: 'student details', include: '[role="dialog"]' });
    await direct.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(direct).toHaveURL(submissionsPath);
    await expectNoSidewaysScroll(direct);

    // The student the teacher's End submitted.
    await direct.getByRole('button', { name: STAYER, exact: true }).click();
    await expect(field(dialog, 'How it ended')).toHaveText('Ended by teacher');
    await expect(marks(dialog)).toHaveText('0 / 2 · 0%');
    await expect(field(dialog, 'Rank')).toHaveText('2 of 2');
    // The close button, 44 px on phones.
    const close = dialog.getByRole('button', { name: 'Close' });
    if (isPhone) {
      // Measured once the card has zoomed in: mid-animation it is still scaled to 95%.
      await waitForAnimations(direct);
      const box = await close.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await close.click();
    await expect(dialog).toBeHidden();
    expect(studentParam(direct)).toBeNull();
  });

  test('a student who isn’t in the session, or a session that isn’t yours, is not found', async ({
    page,
    browser,
  }) => {
    const submissionsPath = submissionsPathOf(exam.livePath);
    await signIn(page, exam.teacher);
    // An unknown participant, and an id that can't be one (the API answers 400).
    for (const pid of [randomUUID(), 'sample']) {
      await test.step(`?student=${pid}`, async () => {
        await page.goto(`${submissionsPath}?student=${pid}`);
        const dialog = details(page);
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('We couldn’t find that.', { exact: true })).toBeVisible();
        await expect(
          dialog.getByText('This student isn’t in this session.', { exact: true }),
        ).toBeVisible();
        await expectNoSidewaysScroll(page);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(page).toHaveURL(submissionsPath);
      });
    }

    // Another teacher's session, an unknown session and a non-UUID one: the page itself.
    const other = await browser.newContext({ baseURL: WEB_URL });
    const otherPage = await other.newPage();
    await signIn(otherPage);
    for (const path of [
      submissionsPath,
      `/sessions/${randomUUID()}/submissions`,
      '/sessions/sample/submissions',
    ]) {
      await test.step(path, async () => {
        await otherPage.goto(path);
        await expect(otherPage.getByRole('heading', { level: 1 })).toHaveText(
          'Student submissions',
        );
        await expect(otherPage.getByText('We couldn’t find that.', { exact: true })).toBeVisible();
        await expect(otherPage.getByText(EXAM)).toBeHidden();
        await expectNoSidewaysScroll(otherPage);
      });
    }
    await other.close();
  });
});
