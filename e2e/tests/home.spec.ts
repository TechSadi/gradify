import { expect } from '@playwright/test';
import { expectNoSidewaysScroll, isPhoneProject } from './helpers';
import { test } from './test';

test.describe('exam code field', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('a 6-digit code opens the exam', async ({ page }) => {
    const form = page.getByRole('form', { name: 'Join an exam' });
    // The navbar's on a desktop, the hero's on a phone. Never both.
    await expect(form).toHaveCount(1);
    await form.getByRole('textbox').fill('482 913');
    await form.getByRole('button').click();
    await expect(page).toHaveURL('/j/482913');
  });

  test('Enter works too', async ({ page }) => {
    const input = page.getByRole('form', { name: 'Join an exam' }).getByRole('textbox');
    await input.fill('482913');
    await input.press('Enter');
    await expect(page).toHaveURL('/j/482913');
  });

  test('an incomplete code opens the join page', async ({ page }) => {
    const input = page.getByRole('form', { name: 'Join an exam' }).getByRole('textbox');
    await input.fill('4829');
    await input.press('Enter');
    await expect(page).toHaveURL('/join');
  });
});

test('opening a question closes the one before', async ({ page }) => {
  await page.goto('/');
  const first = page.getByText('No. Only teachers have accounts.');
  const second = page.getByText('Yes. Upload a PDF or Word file');
  await expect(first).toBeVisible();
  await expect(second).toBeHidden();

  await page.getByText('Can I use my existing exam papers?').click();
  await expect(second).toBeVisible();
  await expect(first).toBeHidden();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`nothing scrolls sideways in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${colorScheme}\\b`));
    await expectNoSidewaysScroll(page);
  });
}

test.describe('on a 390 px phone', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(!isPhoneProject(testInfo), 'phone layout only');
    await page.goto('/');
  });

  test('the navbar menu opens and closes', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Open menu' });
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await expect(menu).toBeHidden();

    await button.click();
    await expect(menu).toBeVisible();
    for (const name of ['How it works', 'Features', 'FAQ', 'Teacher sign up', 'Teacher sign in']) {
      await expect(menu.getByRole('link', { name })).toBeVisible();
    }
    await expectNoSidewaysScroll(page);

    await page.getByRole('button', { name: 'Close menu' }).click();
    await expect(menu).toBeHidden();

    await button.click();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('a menu link goes to its section and closes the menu', async ({ page }) => {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'FAQ' }).click();
    await expect(page).toHaveURL(/#faq$/);
    await expect(page.getByRole('navigation', { name: 'Menu' })).toBeHidden();
  });

  test('the exam code field sits in the hero and works', async ({ page }) => {
    const form = page.getByRole('form', { name: 'Join an exam' });
    await expect(form).toHaveCount(1);
    await expect(page.getByRole('main').getByRole('form', { name: 'Join an exam' })).toBeVisible();
    await form.getByRole('textbox', { name: 'Student? Enter your exam code' }).fill('482 913');
    await form.getByRole('button', { name: 'Join' }).click();
    await expect(page).toHaveURL('/j/482913');
  });

  test('the headline is in the smaller phone sizes', async ({ page }) => {
    const sizes = await page
      .getByRole('heading', { level: 1 })
      .locator('span')
      .evaluateAll((spans) => spans.map((span) => getComputedStyle(span).fontSize));
    expect(sizes).toEqual(['23px', '32px']);
  });
});

test.describe('on a 768 px tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(isPhoneProject(testInfo), 'desktop browser at tablet width');
    await page.goto('/');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`nothing scrolls sideways in the ${colorScheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await expectNoSidewaysScroll(page);
    });
  }

  test('the navbar keeps the code field, and the rest is in the menu', async ({ page }) => {
    const banner = page.getByRole('banner');
    await expect(banner.getByRole('link', { name: 'Teacher sign in' })).toBeVisible();
    await page.getByRole('button', { name: 'Open menu' }).click();
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'FAQ' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Teacher sign up' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Teacher sign in' })).toBeHidden();
    await page.keyboard.press('Escape');

    await banner.getByRole('textbox', { name: 'Student exam code' }).fill('482913');
    await banner.getByRole('button', { name: 'Join exam' }).click();
    await expect(page).toHaveURL('/j/482913');
  });
});
