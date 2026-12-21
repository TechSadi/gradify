// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServerClock, type ServerClock } from '@/features/exam/useServerClock';
import { expectAccessible } from '@/test/axe';
import { LiveNowBanners } from './LiveNowBanner';
import { at, LOBBY, NOW, OPEN, RUNNING } from './sessionFixtures';

let clock: ServerClock;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  clock = createServerClock();
});
afterEach(() => {
  vi.useRealTimers();
});

const banner = (title: string) => screen.getByRole('link', { name: new RegExp(title) });

describe('LiveNowBanners', () => {
  it('shows nothing while nothing is live', () => {
    const { container } = render(<LiveNowBanners sessions={[]} variant="sessions" clock={clock} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByText('LIVE NOW')).toBeNull();
  });

  it('on the sessions page: the code, the counts, the start time and Open live view →', async () => {
    const { container } = render(
      <LiveNowBanners sessions={[RUNNING, OPEN]} variant="sessions" clock={clock} />,
    );

    const list = screen.getByRole('list', { name: 'Live sessions' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    const link = banner(RUNNING.examTitle);
    expect(link.getAttribute('href')).toBe(`/sessions/${RUNNING.id}/live`);
    expect(within(link).getByText('LIVE NOW')).toBeDefined();
    expect(
      within(link).getByText('Code 482 913 · 38 joined · 21 submitted · started 14:00'),
    ).toBeDefined();
    expect(within(link).getByText('Open live view →')).toBeDefined();
    // The sessions page shows no timer.
    expect(within(link).queryByTestId('banner-time-left')).toBeNull();
    expect(
      within(banner(OPEN.examTitle)).getByText(
        'Code 903 377 · 12 joined · 5 submitted · open until 18:00',
      ),
    ).toBeDefined();
    await act(() => vi.runOnlyPendingTimersAsync());
    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('on the dashboard: the join code, the counts, a countdown and Open live view', () => {
    render(<LiveNowBanners sessions={[RUNNING]} variant="dashboard" clock={clock} />);

    const link = banner(RUNNING.examTitle);
    expect(within(link).getByText('Join code 482 913 · 38 joined · 21 submitted')).toBeDefined();
    expect(within(link).getByText('Open live view')).toBeDefined();
    expect(within(link).getByTestId('banner-time-left').textContent).toBe('15:00');

    act(() => vi.advanceTimersByTime(1_000));
    expect(within(link).getByTestId('banner-time-left').textContent).toBe('14:59');
  });

  it('counts down with the server’s clock', () => {
    clock.sample(NOW.getTime() + 60_000);
    render(<LiveNowBanners sessions={[RUNNING]} variant="dashboard" clock={clock} />);
    expect(screen.getByTestId('banner-time-left').textContent).toBe('14:00');
  });

  it('freezes the timer and says Paused while paused', () => {
    const paused = { ...RUNNING, state: 'paused' as const, pausedAt: at(12, 9, 14, 20) };
    render(<LiveNowBanners sessions={[paused]} variant="dashboard" clock={clock} />);

    expect(screen.getByText('Paused')).toBeDefined();
    expect(screen.getByTestId('banner-time-left').textContent).toBe('25:00');
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.getByTestId('banner-time-left').textContent).toBe('25:00');
  });

  it('hides the timer in the lobby and for an open window', () => {
    render(<LiveNowBanners sessions={[LOBBY, OPEN]} variant="dashboard" clock={clock} />);
    expect(screen.queryByTestId('banner-time-left')).toBeNull();
    expect(
      within(banner(LOBBY.examTitle)).getByText('Join code 120 034 · 4 joined · 0 submitted'),
    ).toBeDefined();
  });

  it('pulses the live dot, except with reduced motion', () => {
    render(<LiveNowBanners sessions={[RUNNING]} variant="sessions" clock={clock} />);
    const pulse = screen.getByTestId('live-pulse');
    expect(pulse.getAttribute('class')).toContain('animate-ping');
    expect(pulse.getAttribute('class')).toContain('motion-reduce:hidden');
    expect(pulse.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});
