// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Logo } from './Logo';

describe('Logo', () => {
  it('shows the product name from the config, as text', () => {
    render(<Logo />);
    expect(screen.getByText('Test Name')).toBeDefined();
  });

  it('is white on dark grounds and follows the theme on light ones', () => {
    const { rerender } = render(<Logo variant="onDark" />);
    expect(screen.getByText('Test Name').className).toContain('text-primary-foreground');
    rerender(<Logo variant="onLight" />);
    expect(screen.getByText('Test Name').className).toContain('text-foreground');
  });

  it('scales the tile and the name together', () => {
    const { container } = render(<Logo size={64} />);
    const tile = container.querySelector<HTMLElement>('[aria-hidden="true"]');
    expect(tile?.style.width).toBe('64px');
    expect(tile?.style.borderRadius).toBe('20px');
    expect(screen.getByText('Test Name').style.fontSize).toBe('42px');
  });
});
