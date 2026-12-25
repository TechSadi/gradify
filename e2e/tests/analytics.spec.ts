import { expect, type Page } from '@playwright/test';
import { createTeacher, signIn } from './accounts';
import { expectNoA11yViolations } from './a11y';
import { button } from './exams';
import { expectNoSidewaysScroll } from './helpers';
import { resetJoinLimit } from './limits';
import { joinFromPhone, publishLiveExam } from './live';
import { test } from './test';

// Step 5.3: the /analytics index (DESIGN-NOTES 2.2): every session that has started or ended, in
// the Sessions table styling with only "View results" (SessionsTable variant "analytics"). It
// reads GET /api/sessions; sessions still waiting for their window are left out. Copy from
// apps/web/src/features/analytics/messages.ts.

const TEACHER = 'Aissatou Ndiaye';
const EXAM = 'Hash tables check';
const STUDENT = 'Ousmane Sarr';

const table = (page: Page) => page.getByRole('region', { name: 'Sessions table' });
const sessionRows = (page: Page) => table(page).getByRole('row').filter({ hasText: EXAM });

test.beforeEach(() => resetJoinLimit());

test('an ended session is listed and opens its results', async ({ page, browser }) => {
  // A teacher, a phone and a full exam run: slow on a busy machine.
  test.setTimeout(300_000);
  const exam = await publishLiveExam(browser, TEACHER, EXAM);
  await signIn(page, exam.teacher);
  await page.goto(exam.livePath);
  const student = await joinFromPhone(browser, exam.code, STUDENT);
  await expect(page.getByText('1 student joined')).toBeVisible();
  await button(page, 'Start exam').click();
  await expect(student).toHaveURL(new RegExp(`/exam/${exam.code}$`));
  await button(page, 'End exam now').click();
  await page
    .getByRole('dialog', { name: 'End the exam now?' })
    .getByRole('button', { name: 'End exam now' })
    .click();
  await expect(student).toHaveURL(new RegExp(`/exam/${exam.code}/done$`));
  await student.context().close();

  await page.goto('/analytics');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics');
  await expect(sessionRows(page)).toHaveCount(1);
  const row = sessionRows(page);
  await expect(row).toContainText('1 submitted');
  // Only the link to the results: no Run again or Copy link here.
  await expect(row.getByRole('button', { name: 'Run again' })).toBeHidden();
  await expect(row.getByRole('button', { name: 'Copy link' })).toBeHidden();
  await expectNoSidewaysScroll(page);
  await expectNoA11yViolations(page, { label: 'analytics' });

  await row.getByRole('link', { name: 'View results' }).click();
  await expect(page).toHaveURL(`/sessions/${exam.livePath.split('/')[2]}/results`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(EXAM);
});

test('a teacher with no sessions sees the empty state', async ({ page }) => {
  const teacher = await createTeacher(page.request, 'Seynabou Kane');
  await signIn(page, teacher);
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics');
  await expect(page.getByRole('heading', { name: 'No sessions to analyse yet' })).toBeVisible();
  await expect(
    page.getByText('Sessions appear here once they start.', { exact: true }),
  ).toBeVisible();
  await expect(table(page)).toBeHidden();
  await expectNoSidewaysScroll(page);
  await expectNoA11yViolations(page, { label: 'analytics, empty' });
});
