import { expect, test } from '@playwright/test';
import { signIn } from './accounts';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';
import { resetJoinLimit } from './limits';

// Every screen built so far, at every width in CLAUDE.md's UI rules.
const PUBLIC_ROUTES = [
  '/',
  '/privacy',
  '/terms',
  '/signin',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/join',
  '/j/482913',
  '/exam/482913/lobby',
  '/exam/482913/done',
  '/no-such-page',
  '/dev/design-system',
];

// Behind sign-in (middleware.ts).
const TEACHER_ROUTES = [
  '/dashboard',
  '/exams',
  '/exams/new',
  '/exams/sample/import',
  '/exams/sample/publish',
  '/sessions',
  '/sessions/sample/submissions',
  '/analytics',
  '/settings',
  '/settings?tab=plan',
  '/settings?tab=notifications',
  '/exams/sample/edit',
  '/exams/sample/preview',
  '/sessions/sample/live',
  '/sessions/sample/results',
];

test.describe('no sideways scroll', () => {
  // Resizing a desktop browser covers every width; the phone project has its own checks.
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
    // Five page loads per test; the dev server compiles each route on its first visit.
    test.slow();
  });

  for (const route of PUBLIC_ROUTES) {
    test(route, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(route);
        await test.step(`${width} px`, () => expectNoSidewaysScroll(page));
      }
    });
  }

  // No session in this tab: the exam asks the student to join again (step 2.8).
  test('/exam/482913', async ({ page }) => {
    resetJoinLimit();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/exam/482913');
      await expect(page.getByRole('heading', { name: 'Join the exam again' })).toBeVisible();
      await expect(
        page.getByText('Your exam link has expired. Join again with the code.'),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: 'Join again' })).toHaveAttribute(
        'href',
        '/j/482913',
      );
      await test.step(`${width} px`, () => expectNoSidewaysScroll(page));
    }
  });

  // One test and one sign-in: sign-in is rate limited, and the refresh cookie rotates on
  // every page load, so the pages are visited one after another in the same browser.
  test('teacher pages', async ({ page }) => {
    test.setTimeout(10 * 60_000);
    await signIn(page);
    for (const route of TEACHER_ROUTES) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(route);
        // Still signed in (not sent to /signin), and past the loading state.
        await expect(page).toHaveURL(route);
        await expect(page.getByRole('main')).toBeVisible();
        await test.step(`${route} at ${width} px`, () => expectNoSidewaysScroll(page));
      }
    }
  });
});

test.describe('app shell', () => {
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
  });

  const cases = [
    { width: 390, tabBar: true, sidebar: false, labels: false },
    { width: 768, tabBar: false, sidebar: true, labels: false },
    { width: 1024, tabBar: false, sidebar: true, labels: true },
  ];

  test('at 390, 768 and 1024 px', async ({ page }) => {
    await signIn(page);
    for (const { width, tabBar, sidebar, labels } of cases) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard');
      const aside = page.getByRole('complementary', { name: 'Sidebar' });
      await expect(aside).toBeVisible({ visible: sidebar });
      // The tab bar is the only "Main" navigation outside the sidebar.
      await expect(page.locator('nav[aria-label="Main"]:not(aside nav)')).toBeVisible({
        visible: tabBar,
      });
      if (sidebar) await expect(aside.getByText('Workspace')).toBeVisible({ visible: labels });
    }
  });
});
