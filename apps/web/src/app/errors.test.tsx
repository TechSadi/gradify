// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportError } from '@/lib/sentry';
import { expectAccessible } from '@/test/axe';
import ErrorPage from './error';
import NotFound from './not-found';

vi.mock('@/lib/sentry', () => ({ reportError: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('404 page', () => {
  it('shows the mockup copy and the way home', async () => {
    const { container } = render(<NotFound />);
    expect(screen.getByText('404')).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined();
    expect(
      screen.getByText('The page you’re looking for doesn’t exist or has moved.'),
    ).toBeDefined();
    const link = screen.getByRole('link', { name: 'Go to homepage' });
    expect(link.getAttribute('href')).toBe('/');
    await expectAccessible(container);
  });
});

describe('error page', () => {
  it('reloads, and never shows the error itself', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const { container } = render(<ErrorPage error={new Error('hunter2')} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeDefined();
    expect(container.textContent).not.toContain('hunter2');
    await expectAccessible(container);
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reports the error, which the boundary would otherwise swallow', () => {
    const error = new Error('boom');
    render(<ErrorPage error={error} />);

    expect(reportError).toHaveBeenCalledExactlyOnceWith(error);
  });
});
