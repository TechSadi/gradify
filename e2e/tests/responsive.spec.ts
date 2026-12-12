import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, isPhoneProject, WIDTHS } from './helpers';

// Every screen built so far, at every width in CLAUDE.md's UI rules.
const ROUTES = [
  '/',
  '/privacy',
  '/terms',
  '/signin',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/join',
  '/j/482913',
  '/exam/482913',
  '/exam/482913/lobby',
  '/exam/482913/done',
  '/dashboard',
  '/exams',
  '/exams/new',
  '/exams/sample/import',
  '/exams/sample/publish',
  '/sessions',
  '/sessions/sample/submissions',
  '/analytics',
  '/settings',
  '/exams/sample/edit',
  '/exams/sample/preview',
  '/sessions/sample/live',
  '/sessions/sample/results',
  '/no-such-page',
  '/dev/design-system',
];

test.describe('no sideways scroll', () => {
  // Resizing a desktop browser covers every width; the phone project has its own checks.
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(isPhoneProject(testInfo), 'resizes the desktop browser');
    // Five page loads per test; the dev server compiles each route on its first visit.
    test.slow();
  });

  for (const route of ROUTES) {
    test(route, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(route);
        await test.step(`${width} px`, () => expectNoSidewaysScroll(page));
      }
    });
  }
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

  for (const { width, tabBar, sidebar, labels } of cases) {
    test(`at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard');
      const aside = page.getByRole('complementary', { name: 'Sidebar' });
      await expect(aside).toBeVisible({ visible: sidebar });
      // The tab bar is the only "Main" navigation outside the sidebar.
      await expect(page.locator('nav[aria-label="Main"]:not(aside nav)')).toBeVisible({
        visible: tabBar,
      });
      if (sidebar) await expect(aside.getByText('Workspace')).toBeVisible({ visible: labels });
    });
  }
});
