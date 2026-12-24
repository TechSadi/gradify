import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 AA (CLAUDE.md, UI rules): every A and AA rule axe has, none turned off. */
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface A11yOptions {
  /** Says which screen was checked in the failure message, e.g. 'exam screen, dark'. */
  label?: string;
  /** Limits the check to part of the page, e.g. an open dialog. */
  include?: string;
}

/**
 * Waits until open/close animations have ended. Endless animations (spinners, skeleton pulse)
 * are left out of the wait. Mid-animation a dialog is still zoomed to 95% and fading in, so
 * sizes and colours measured then are not the ones anyone sees once it settles.
 */
export async function waitForAnimations(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
      .every((animation) => animation.playState !== 'running'),
  );
}

/** The page has no axe violations of WCAG 2.2 A or AA. */
export async function expectNoA11yViolations(page: Page, { label, include }: A11yOptions = {}) {
  // Mid-fade, colours are blended with what is behind them and axe measures contrast that no
  // one sees once the screen settles (e.g. a dialog's 200 ms fade-in).
  await waitForAnimations(page);
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();

  const report = violations
    .map((violation) => {
      const targets = violation.nodes
        .map((node) => `    - ${node.target.join(' ')}\n      ${node.failureSummary ?? ''}`)
        .join('\n');
      return `${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help}\n  ${violation.helpUrl}\n${targets}`;
    })
    .join('\n\n');
  const where = label ? ` on ${label}` : '';
  expect(
    violations,
    `${violations.length} axe violation(s)${where} at ${page.url()}\n${report}`,
  ).toEqual([]);
}
