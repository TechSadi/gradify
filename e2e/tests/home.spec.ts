import { expect, test } from '@playwright/test';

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
    const sidewaysScroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sidewaysScroll).toBe(0);
  });
}
