// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/common/ThemeProvider';
import Page from './page';

const config = vi.hoisted(() => ({ APP_NAME: 'Test Name', IS_PRODUCTION: false }));
vi.mock('@/config', () => config);

describe('/dev/design-system', () => {
  it('is a 404 in production', () => {
    config.IS_PRODUCTION = true;
    try {
      expect(() => Page()).toThrow(/404/);
    } finally {
      config.IS_PRODUCTION = false;
    }
  });

  it('shows every colour token in both themes', () => {
    const { container } = render(
      <ThemeProvider>
        <Page />
      </ThemeProvider>,
    );
    expect(container.querySelector('h1')?.textContent).toBe('Test Name design system · Style C');

    // Read once: a Testing Library query per token is slow on a page this big.
    const texts = [...container.querySelectorAll('div:not(:has(*))')].map((el) => el.textContent);
    const css = readFileSync('src/styles/tokens.css', 'utf8');
    const names = new Set([...css.matchAll(/(--[\w-]+): #/g)].map(([, name]) => name));
    expect(names.size).toBeGreaterThanOrEqual(48);
    for (const name of names) expect(texts.filter((text) => text === name)).toHaveLength(2);
  });
});
