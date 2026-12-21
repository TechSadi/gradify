// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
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

  it('says a quiet "Reconnecting…" at once while the server restarts', () => {
    render(
      <ConnectionBanner connected restarting detail="Your answers are saved." onRetry={vi.fn()} />,
    );
    expect(screen.getByRole('status').textContent).toBe('Reconnecting…');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('becomes the normal banner at once when a restart takes too long', () => {
    const { rerender } = render(<ConnectionBanner connected={false} restarting />);
    const status = screen.getByRole('status');
    act(() => vi.advanceTimersByTime(90_000));
    expect(status.textContent).toBe('Reconnecting…');
    rerender(<ConnectionBanner connected={false} restarting={false} />);
    // The same region, so screen readers hear the change.
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe(TEXT);
  });

  it('still waits its 3 s when a restart ends just after the drop', () => {
    const { rerender } = render(<ConnectionBanner connected={false} restarting />);
    act(() => vi.advanceTimersByTime(1_000));
    rerender(<ConnectionBanner connected={false} />);
    expect(screen.getByRole('status').textContent).toBe('');
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByRole('status').textContent).toBe(TEXT);
  });

  it('offers Retry now, outside the announced message and at least 44 px high', () => {
    const onRetry = vi.fn();
    render(<ConnectionBanner connected={false} delayMs={0} onRetry={onRetry} />);
    expect(screen.queryByRole('button')).toBeNull();
    act(() => vi.advanceTimersByTime(0));
    const retry = screen.getByRole('button', { name: 'Retry now' });
    expect(screen.getByRole('status').contains(retry)).toBe(false);
    // h-11 is 44 px, also from 768 px where buttons are usually lower.
    expect(retry.className.split(' ')).toEqual(expect.arrayContaining(['h-11', 'md:h-11']));
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('is accessible with Retry now, and while restarting', async () => {
    vi.useRealTimers();
    const props = { connected: false, delayMs: 0, onRetry: vi.fn() };
    const { container, rerender } = render(<ConnectionBanner {...props} />);
    await screen.findByRole('button', { name: 'Retry now' });
    await expectAccessible(container);
    rerender(<ConnectionBanner {...props} restarting />);
    await expectAccessible(container);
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
