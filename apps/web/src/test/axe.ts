import axe from 'axe-core';
import { expect } from 'vitest';

/** Colour contrast needs a real browser; tokens.test.ts checks the colour pairs. */
export async function expectAccessible(container: Element) {
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map(({ id, help }) => `${id}: ${help}`)).toEqual([]);
}
