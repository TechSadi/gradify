// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { QrCode } from './QrCode';

const modulesOf = (container: HTMLElement) =>
  [...container.querySelectorAll('svg path')].map((path) => path.getAttribute('d')).join('|');

describe('QrCode', () => {
  it('is one image with its label', async () => {
    const { container } = render(
      <QrCode value="https://example.com/j/482913" label="QR code to join" />,
    );
    const image = screen.getByRole('img', { name: 'QR code to join' });
    expect(image.querySelector('svg')).not.toBeNull();
    // The SVG itself is hidden, so the code is read out once.
    expect(image.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    await expectAccessible(container);
  });

  it('encodes its value', () => {
    const first = render(<QrCode value="https://example.com/j/482913" label="QR" />);
    const same = render(<QrCode value="https://example.com/j/482913" label="QR" />);
    const other = render(<QrCode value="https://example.com/j/731004" label="QR" />);
    expect(modulesOf(first.container)).not.toBe('');
    expect(modulesOf(first.container)).toBe(modulesOf(same.container));
    expect(modulesOf(first.container)).not.toBe(modulesOf(other.container));
  });

  it('draws dark modules with the QR token, with a quiet zone of 4 modules', () => {
    const { container } = render(<QrCode value="https://example.com/j/482913" label="QR" />);
    const svg = container.querySelector('svg');
    // At least 21 modules (version 1) plus 4 on each side.
    expect(svg?.getAttribute('viewBox')).toMatch(/^0 0 (\d+) \1$/);
    const size = Number(svg?.getAttribute('viewBox')?.split(' ')[2]);
    expect(size).toBeGreaterThanOrEqual(21 + 8);
    expect(container.querySelector('path[fill="currentColor"]')).not.toBeNull();
    expect(svg?.getAttribute('class')).toContain('text-[color:var(--qr-module)]');
  });
});
