import { expect, type Page, type TestInfo } from '@playwright/test';

/** Phone, mockup phone, tablet, laptop, desktop (CLAUDE.md, UI rules). */
export const WIDTHS = [360, 390, 768, 1024, 1440] as const;

/** The page is never wider than the window. */
export async function expectNoSidewaysScroll(page: Page) {
  const sidewaysScroll = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sidewaysScroll, `scrolls ${sidewaysScroll} px sideways`).toBe(0);
}

/** For tests that only make sense on the 390 px phone project. */
export const isPhoneProject = (testInfo: TestInfo) => testInfo.project.name === 'mobile-webkit';
