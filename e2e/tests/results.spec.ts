import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { signIn } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button, choose } from './exams';
import { exportExcel, exportPdf, readPdfText, readWorkbook, XLSX_SHEETS } from './exports';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { resetJoinLimit } from './limits';
import { joinFromPhone, type LiveExam, publishLiveExam } from './live';
import { test } from './test';

// Step 5.1: /sessions/[sessionId]/results, Overview tab; step 5.2: Questions and Students tabs
// and the Across sessions table (DESIGN-NOTES 2.2 row 16; mockup tpl-Results /
// tpl-ResultsMobile). Copy from apps/web/src/features/results/messages.ts.
// The numbers come from GET /api/sessions/:id/results (the session_stats cache,
// docs/ARCHITECTURE.md). While the session runs the page follows the roster over the socket
// (live:watch, roster:update, session:ended), with no polling. Step 5.4: Export Excel
// (GET /api/sessions/:id/export.xlsx); the workbook's cells are covered by the API's tests.

const TEACHER = 'Fatou Sow';
const EXAM = 'Graphs and trees check';
/** All right (2 / 2), half right (1 / 2), and nothing answered (0 / 2, submitted on End). */
const ALL_RIGHT = 'Lamine Gueye';
const HALF_RIGHT = 'Coumba Diop';
const NOTHING = 'Pape Ndiaye';

/** publishLiveExam's two questions (exams.ts, buildExam): Q1 multiple choice, Q2 true/false. */
const Q1 = 'Which graph has no cycles?';
const Q2 = 'A tree is a graph.';

/** No reload and no polling: the number has to arrive over the socket. */
const LIVE_TIMEOUT = 5_000;

const sessionIdOf = (livePath: string) => livePath.split('/')[2] ?? '';
const resultsPathOf = (livePath: string) => `/sessions/${sessionIdOf(livePath)}/results`;

/** A stat card's value: the paragraph after its label. */
const stat = (page: Page, label: string): Locator =>
  page
    .getByRole('main')
    .locator('p', { hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::p[1]');
/** The card around a stat, for its place on screen. */
const statCard = (page: Page, label: string): Locator =>
  page
    .getByRole('main')
    .locator('p', { hasText: new RegExp(`^${label}$`) })
    .locator('..');

const distribution = (page: Page) =>
  page.getByRole('region', { name: 'Score distribution', exact: true });
const hardest = (page: Page) => page.getByRole('region', { name: 'Hardest questions' });
const bar = (page: Page, count: number, range: string) =>
  distribution(page).getByRole('button', {
    name: `${count} students scored ${range} percent`,
    exact: true,
  });
/** The Questions and Students tables (each scrolls inside its own region on phones). */
const questionsTable = (page: Page) =>
  page.getByRole('region', { name: 'Questions', exact: true }).getByRole('table');
const studentsTable = (page: Page) =>
  page.getByRole('region', { name: 'Students', exact: true }).getByRole('table');
const bodyRows = (table: Locator) => table.locator('tbody tr');
const liveBadge = (page: Page) => page.locator('header').getByText('Live', { exact: true });
const subtitle = (page: Page) => page.locator('header h1 + p');

/** The answers a student gives; a question left out stays unanswered. */
interface Answers {
  [Q1]?: 'Tree' | 'Stack';
  [Q2]?: 'True' | 'False';
}

/**
 * Goes through both questions (the order is shuffled), gives the answers asked for, waits for
 * each to save, and submits.
 */
async function answerAndSubmit(student: Page, answers: Answers) {
  for (const index of [0, 1]) {
    const stem = await student.getByRole('heading', { level: 1 }).innerText();
    const option = stem.includes('no cycles') ? answers[Q1] : answers[Q2];
    if (option) {
      await choose(student, option);
      await expect(student.getByRole('status').filter({ hasText: /^Saved$|Saving…/ })).toHaveText(
        'Saved',
      );
    }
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

test.describe('session results', () => {
  let exam: LiveExam;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    exam = await publishLiveExam(browser, TEACHER, EXAM);
  });

  test.beforeEach(() => resetJoinLimit());

  test('follows the session while it runs and shows the overview once it ends', async ({
    page,
    browser,
  }, testInfo) => {
    // A teacher on two pages and three phones: slow on a busy machine.
    test.setTimeout(480_000);
    const { code } = exam;
    const resultsPath = resultsPathOf(exam.livePath);
    await signIn(page, exam.teacher);
    await page.goto(exam.livePath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);

    const allRight = await joinFromPhone(browser, code, ALL_RIGHT);
    const halfRight = await joinFromPhone(browser, code, HALF_RIGHT);
    const nothing = await joinFromPhone(browser, code, NOTHING);
    await expect(page.getByText('3 students joined')).toBeVisible();
    await button(page, 'Start exam').click();
    for (const student of [allRight, halfRight, nothing]) {
      await expect(student).toHaveURL(new RegExp(`/exam/${code}$`));
    }

    // The results page, open next to the live view while the exam runs.
    const results = await page.context().newPage();
    const fetches: string[] = [];
    results.on('request', (req) => {
      if (req.method() === 'GET' && req.url().includes(`/api${resultsPath}`)) {
        fetches.push(req.url());
      }
    });
    await results.goto(resultsPath);
    await expect(results.getByRole('heading', { level: 1 })).toHaveText(EXAM);
    await expect(liveBadge(results)).toBeVisible();
    await expect(subtitle(results)).toHaveText('Live classroom · version 1');
    await expect(
      results.getByRole('tablist', { name: 'Results sections' }).getByRole('tab'),
    ).toHaveText(['Overview', 'Questions', 'Students']);
    await expect(stat(results, 'Submitted')).toHaveText('0 / 3');
    for (const label of ['Average', 'Median', 'Highest', 'Average time']) {
      await expect(stat(results, label)).toHaveText('—');
    }
    await expect(results.getByText('No submissions yet', { exact: true })).toBeVisible();
    await expect(
      results.getByText('The results appear here as students submit.', { exact: true }),
    ).toBeVisible();
    await expectNoSidewaysScroll(results);

    // Nothing changes, so nothing is fetched: the page doesn't poll.
    await results.evaluate(() => {
      (window as unknown as { notReloaded?: boolean }).notReloaded = true;
    });
    const fetchesAtRest = fetches.length;
    await results.waitForTimeout(3_000);
    expect(fetches.length, 'results fetched with nothing changed').toBe(fetchesAtRest);

    // A student submits: the count moves without a reload.
    await answerAndSubmit(allRight, { [Q1]: 'Stack', [Q2]: 'True' });
    await expect(stat(results, 'Submitted')).toHaveText('1 / 3', { timeout: LIVE_TIMEOUT });
    await expect(stat(results, 'Highest')).toHaveText('100%');
    await expect(results.getByText('No submissions yet')).toBeHidden();
    expect(
      await results.evaluate(() => (window as unknown as { notReloaded?: boolean }).notReloaded),
    ).toBe(true);

    await answerAndSubmit(halfRight, { [Q1]: 'Tree', [Q2]: 'True' });
    await expect(stat(results, 'Submitted')).toHaveText('2 / 3', { timeout: LIVE_TIMEOUT });

    // The teacher ends the exam: the last student is submitted with nothing answered, and the
    // results page shows the closed session, still without a reload.
    await button(page, 'End exam now').click();
    await page
      .getByRole('dialog', { name: 'End the exam now?' })
      .getByRole('button', { name: 'End exam now' })
      .click();
    await expect(nothing).toHaveURL(new RegExp(`/exam/${code}/done$`));
    await expect(liveBadge(results)).toBeHidden({ timeout: LIVE_TIMEOUT });
    await expect(subtitle(results)).toHaveText(
      /^Live classroom · closed \d{1,2} [A-Z][a-z]{2}( \d{4})?, \d{2}:\d{2} · version 1$/,
    );
    expect(
      await results.evaluate(() => (window as unknown as { notReloaded?: boolean }).notReloaded),
    ).toBe(true);

    // 100%, 50% and 0%.
    await expect(stat(results, 'Submitted')).toHaveText('3 / 3');
    await expect(stat(results, 'Average')).toHaveText('50%');
    await expect(stat(results, 'Median')).toHaveText('50%');
    await expect(stat(results, 'Highest')).toHaveText('100%');
    await expect(stat(results, 'Average time')).toHaveText(/^\d+:\d{2}$/);

    // One student in each of 0–9, 50–59 and 90–100; the other bins are empty.
    const chart = distribution(results);
    await expect(chart.getByRole('button')).toHaveCount(10);
    const counts = [1, 0, 0, 0, 0, 1, 0, 0, 0, 1];
    for (const [i, count] of counts.entries()) {
      const range = `${i * 10}–${i === 9 ? 100 : i * 10 + 9}`;
      await expect(bar(results, count, range)).toBeVisible();
    }
    // The same numbers in the screen-reader table.
    const table = chart.getByRole('table', { name: 'Score distribution' });
    await expect(table.getByRole('columnheader')).toHaveText(['Score (%)', 'Number of students']);
    await expect(table.getByRole('row').nth(6)).toHaveText(/50–59\s*1/);
    await expect(chart.getByText('Score (%) · number of students')).toBeVisible();

    // Focusing a bar names its numbers above the chart; the next bar by keyboard does the same.
    const caption = chart.getByText(/^Hover a bar for details$|students scored .*%$/);
    await expect(caption).toHaveText('Hover a bar for details');
    await bar(results, 1, '50–59').focus();
    await expect(caption).toHaveText('1 students scored 50–59%');
    if (!isPhoneProject(testInfo)) {
      await results.keyboard.press('Tab');
      await expect(bar(results, 0, '60–69')).toBeFocused();
      await expect(caption).toHaveText('0 students scored 60–69%');
      await results.keyboard.press('Shift+Tab');
      await bar(results, 1, '90–100').hover();
      await expect(caption).toHaveText('1 students scored 90–100%');
    }

    // Q1 (multiple choice): only the first student was right. Q2: the first two were.
    const rows = hardest(results).getByRole('listitem');
    await expect(hardest(results)).toContainText('Share of students who answered correctly');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveText(/^Q1\s*Which graph has no cycles\?\s*33%$/);
    await expect(rows.nth(1)).toHaveText(/^Q2\s*A tree is a graph\.\s*67%$/);

    // Bin labels: the whole range from 640 px, only its start on phones.
    await expect(chart.locator('[data-bin-label="90–100"]')).toHaveText(
      isPhoneProject(testInfo) ? '90' : '90–100',
      { useInnerText: true },
    );

    await expectNoSidewaysScroll(results);
    await expectNoA11yViolations(results, { label: 'results overview' });
    if (isPhoneProject(testInfo)) {
      // Two cards a row; Average time takes the last row on its own.
      const box = async (label: string) => {
        const found = await statCard(results, label).boundingBox();
        if (!found) throw new Error(`${label} is not on screen`);
        return found;
      };
      const [submitted, average, median, averageTime] = await Promise.all(
        ['Submitted', 'Average', 'Median', 'Average time'].map(box),
      );
      if (!submitted || !average || !median || !averageTime) throw new Error('no card');
      expect(Math.abs(submitted.y - average.y)).toBeLessThan(1);
      expect(average.x).toBeGreaterThan(submitted.x + submitted.width - 1);
      expect(median.y).toBeGreaterThan(submitted.y + submitted.height - 1);
      expect(Math.abs(median.x - submitted.x)).toBeLessThan(1);
      expect(averageTime.width).toBeGreaterThan(submitted.width * 1.5);
    }

    // Reloaded, the closed session reads the same numbers (from the cache).
    await results.reload();
    await expect(stat(results, 'Submitted')).toHaveText('3 / 3');
    await expect(stat(results, 'Average')).toHaveText('50%');
    await expect(liveBadge(results)).toBeHidden();
    // One session of this exam: no "Across sessions" table to compare with.
    await expect(results.getByRole('heading', { name: 'Across sessions' })).toBeHidden();

    // Step 5.4: Export Excel downloads the workbook. The header with both buttons still fits
    // the phone.
    await expect(button(results, 'Export PDF')).toBeVisible();
    await expect(button(results, 'Export Excel')).toBeVisible();
    await expectNoSidewaysScroll(results);

    // Step 5.5: Export PDF downloads the results report: the exam, the numbers above, the
    // question stems and the students by rank.
    const pdf = (await readPdfText(await exportPdf(results), testInfo)).replace(/\s+/g, ' ');
    for (const text of [
      'RESULTS REPORT',
      EXAM,
      '3 / 3',
      'Score distribution',
      'Which graph has no cycles?',
      'A tree is a graph.',
    ]) {
      expect(pdf).toContain(text);
    }
    const ranks = [ALL_RIGHT, HALF_RIGHT, NOTHING].map((name) => pdf.indexOf(name));
    expect(ranks.every((at) => at >= 0)).toBe(true);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    await expectNoSidewaysScroll(results);
    const workbook = await readWorkbook(await exportExcel(results), testInfo);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(XLSX_SHEETS);
    const sheet = workbook.getWorksheet('Students');
    if (!sheet) throw new Error('no Students sheet');
    // A header row and one row per student, by rank; no monitoring column.
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Name',
      'Score (out of 2)',
      'Percent',
      'Started',
      'Submitted',
      'Time taken',
      'How it ended',
    ]);
    expect(sheet.rowCount).toBe(4);
    const sheetRows = [2, 3, 4].map((n) => sheet.getRow(n));
    expect(
      sheetRows.map((r) => [r.getCell(1).value, r.getCell(2).value, r.getCell(7).value]),
    ).toEqual([
      [ALL_RIGHT, 2, 'Submitted'],
      [HALF_RIGHT, 1, 'Submitted'],
      [NOTHING, 0, 'Ended by teacher'],
    ]);
    const summary = workbook.getWorksheet('Summary');
    expect(summary?.getRow(2).values).toEqual([undefined, 'Exam', EXAM]);

    // Step 5.2, Questions tab: hardest first, aggregates only.
    await results.getByRole('tab', { name: 'Questions' }).click();
    const questions = questionsTable(results);
    await expect(questions.getByRole('columnheader')).toHaveText([
      'Question',
      'Type',
      'Correct',
      'Discrimination',
      'Avg time',
      'Most common wrong answer',
    ]);
    const questionRows = bodyRows(questions);
    await expect(questionRows).toHaveCount(2);
    // Q1: only Lamine was right; Coumba chose "Tree". Three students, so no discrimination yet.
    // Q2: Lamine and Coumba were right; Pape left it unanswered, which counts as wrong but gives
    // no wrong answer to show.
    await expect(questionRows.nth(0).getByRole('cell')).toHaveText([
      `Q1 ${Q1}`,
      'Multiple choice',
      '33%',
      '—',
      /^\d+:\d{2}$/,
      'Tree',
    ]);
    await expect(questionRows.nth(1).getByRole('cell')).toHaveText([
      `Q2 ${Q2}`,
      'True / False',
      '67%',
      '—',
      /^\d+:\d{2}$/,
      '—',
    ]);
    await expect(
      results.getByText('Discrimination shows once 10 students have submitted.', { exact: true }),
    ).toBeVisible();
    await expectNoSidewaysScroll(results);
    await expectNoA11yViolations(results, { label: 'results questions' });

    // Students tab: by rank, with how each attempt ended. Never their answers.
    await results.getByRole('tab', { name: 'Students' }).click();
    const students = studentsTable(results);
    await expect(students.getByRole('columnheader')).toHaveText([
      'Rank',
      'Student',
      'Score',
      'Time',
      'Submitted',
      'Proctoring',
    ]);
    const studentRows = bodyRows(students);
    await expect(studentRows).toHaveCount(3);
    const expected = [
      ['1', ALL_RIGHT, '2 / 2', 'By student'],
      ['2', HALF_RIGHT, '1 / 2', 'By student'],
      // Submitted with nothing answered when the teacher ended the exam.
      ['3', NOTHING, '0 / 2', 'Ended by teacher'],
    ] as const;
    for (const [i, [rank, name, score, ending]] of expected.entries()) {
      await expect(studentRows.nth(i).getByRole('cell')).toHaveText([
        rank,
        name,
        score,
        /^\d+:\d{2}$/,
        ending,
        'No events',
      ]);
    }
    await expectNoSidewaysScroll(results);
    await expectNoA11yViolations(results, { label: 'results students' });

    for (const student of [allRight, halfRight, nothing]) await student.context().close();
  });

  test('another teacher’s session or an unknown id is not found', async ({ page }) => {
    // The shared e2e teacher, who doesn't own the session.
    await signIn(page);
    const paths = [resultsPathOf(exam.livePath), `/sessions/${randomUUID()}/results`];
    // Not a UUID: the API refuses it (400), and the page says the same.
    paths.push('/sessions/sample/results');
    for (const path of paths) {
      await test.step(path, async () => {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Results and analytics');
        await expect(page.getByText('We couldn’t find that.', { exact: true })).toBeVisible();
        await expect(
          page.getByText('This session doesn’t exist, or it belongs to another teacher.', {
            exact: true,
          }),
        ).toBeVisible();
        await expect(page.getByText(EXAM)).toBeHidden();
        await expectNoSidewaysScroll(page);
      });
    }
  });
});
