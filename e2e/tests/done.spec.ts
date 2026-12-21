import { expect, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';
import { join, publishScheduledExam } from './student';
import { test } from './test';

// Step 2.9: /exam/[code]/done (mockup StyleCSubmitted; DESIGN-NOTES 2.3 row 20). The real
// submit, reload and redirect are in exam.spec.ts. Here the student joins for real, and only the
// result route's answer is stubbed: waiting for a real timer to reach zero would take minutes,
// and the server side of "Time's up" (the deadline timer, the sweeper, boot recovery) is in
// apps/api/test/integration/scheduler.int-spec.ts.

const RESULT_ROUTE = '**/api/student/attempt/result';

/** attemptResultSchema in packages/shared/src/schemas/student.ts (e2e doesn't depend on it). */
interface AttemptResult {
  attemptId: string;
  reason: 'student' | 'time_up' | 'teacher_ended' | 'window_closed' | 'violations';
  score: number;
  maxScore: number;
  percent: number;
}

/** What the server sends after its deadline timer finalized the attempt. */
const TIME_UP: AttemptResult = {
  attemptId: '00000000-0000-4000-8000-000000000001',
  reason: 'time_up',
  score: 1,
  maxScore: 3,
  percent: 33,
};

/** Answers the result route with `result` once `release` is called. */
async function holdResult(page: Page, result: AttemptResult) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(RESULT_ROUTE, async (route) => {
    await released;
    await route.fulfill({ json: result, headers: { 'cache-control': 'no-store' } });
  });
  return release;
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });

test.beforeEach(() => resetJoinLimit());

test.describe('the done page', () => {
  let code: string;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    code = await publishScheduledExam(browser, 15);
  });

  test('sends a student who has not submitted back to the exam', async ({ page }) => {
    await join(page, code, 'Ibrahima Fall');
    // The real route answers 409 ATTEMPT_IN_PROGRESS (or 404 before Start exam).
    await page.goto(`/exam/${code}/done`);
    await expect(page).toHaveURL(new RegExp(`/exam/${code}$`));
    await expect(page.getByRole('button', { name: 'Start exam', exact: true })).toBeVisible();
  });

  test('shows Submitting… and then Time’s up with the score', async ({ page }, testInfo) => {
    await join(page, code, 'Khady Sow');
    const release = await holdResult(page, TIME_UP);
    await page.goto(`/exam/${code}/done`);

    // Submitting…, announced while the score loads.
    const waiting = page.getByRole('status').filter({ hasText: 'Submitting your answers…' });
    await expect(waiting).toBeVisible();
    await expect(waiting).toContainText('Please keep this tab open for a moment.');
    await expectNoSidewaysScroll(page);

    release();
    await expect(heading(page)).toHaveText('Time’s up');
    await expect(heading(page)).toBeFocused();
    await expect(
      page.getByText('Your answers were submitted automatically when the timer reached zero.'),
    ).toBeVisible();
    // No greeting on this variant.
    await expect(page.getByText(/Well done/)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'YOUR SCORE' })).toBeVisible();
    await expect(page.getByText('1 / 3 · 33%', { exact: true })).toBeAttached();
    await expect(page.getByText('/ 3', { exact: true })).toBeVisible();
    await expect(page.getByText('33%', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'Your teacher will share the answers and feedback. You can close this tab now.',
      ),
    ).toBeVisible();

    // The 390 px phone of the mockups, then every width, in light and dark.
    if (isPhoneProject(testInfo)) {
      expect(page.viewportSize()?.width).toBe(390);
      await expectNoSidewaysScroll(page);
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await expect(heading(page)).toHaveText('Time’s up');
        await expectNoSidewaysScroll(page);
      }
    }
  });
});
