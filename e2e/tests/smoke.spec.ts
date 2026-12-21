import { expect } from '@playwright/test';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { test } from './test';

test('the homepage opens', async ({ page }, testInfo) => {
  const response = await page.goto('/');

  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // On phones "Teacher sign in" lives in the navbar menu (DESIGN-NOTES.md 4.4).
  if (isPhoneProject(testInfo)) await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(page.getByRole('link', { name: 'Teacher sign in' })).toBeVisible();

  await expectNoSidewaysScroll(page);
});
