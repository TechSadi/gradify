// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { CONNECTION_BANNER_DELAY_MS, ConnectionBanner } from './ConnectionBanner';

const TEXT = 'Connection lost, reconnecting…';

describe('ConnectionBanner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits 3 s before it says the connection is lost', () => {
    expect(CONNECTION_BANNER_DELAY_MS).toBe(3_000);
    render(<ConnectionBanner connected={false} />);
    expect(screen.queryByText(TEXT)).toBeNull();
    act(() => vi.advanceTimersByTime(2_999));
    expect(screen.queryByText(TEXT)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status').textContent).toBe(TEXT);
  });

  it('shows nothing for a short drop', () => {
    const { rerender } = render(<ConnectionBanner connected={false} />);
    act(() => vi.advanceTimersByTime(2_000));
    rerender(<ConnectionBanner connected />);
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('goes away when the connection is back', () => {
    const { rerender } = render(<ConnectionBanner connected={false} />);
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText(TEXT)).toBeTruthy();
    rerender(<ConnectionBanner connected />);
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it('keeps an empty status region while connected, so the message is announced', () => {
    render(<ConnectionBanner connected />);
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('can add a line under the title, and is accessible', async () => {
    vi.useRealTimers();
    const { container } = render(
      <ConnectionBanner connected={false} delayMs={0} detail="Your answers are saved." />,
    );
    expect(await screen.findByText('Your answers are saved.')).toBeTruthy();
    await expectAccessible(container);
  });
});
