// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSound, unlock } from '@/lib/sound';
import { expectAccessible } from '@/test/axe';
import { StaticTimerPill, TimerPill } from './TimerPill';
import { createServerClock } from './useServerClock';

const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));

const START = 1_765_000_000_000;

class FakeAudio {
  static plays = 0;
  preload = '';
  muted = false;
  currentTime = 0;
  play = vi.fn(() => {
    if (!this.muted) FakeAudio.plays += 1;
    return Promise.resolve();
  });
  pause = vi.fn();
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  FakeAudio.plays = 0;
  vi.stubGlobal('Audio', FakeAudio);
  resetSound();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const timer = () => screen.getByRole('timer', { name: 'Time left' });
const announced = () => screen.getByTestId('timer-announcer').textContent;
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

function renderPill(secondsLeft: number, onExpire = vi.fn()) {
  const clock = createServerClock();
  const view = render(
    <TimerPill deadlineAt={START + secondsLeft * 1_000} clock={clock} onExpire={onExpire} />,
  );
  return { ...view, onExpire };
}

describe('TimerPill', () => {
  it('shows the time left like the mockup, in tabular figures, and is accessible', async () => {
    const { container } = renderPill(684);
    expect(timer().textContent).toBe('11:24');
    expect(timer().className).toContain('tabular-nums');
    expect(timer().className).not.toContain('bg-warning-soft');
    advance(1_000);
    expect(timer().textContent).toBe('11:23');
    // axe waits on real timers.
    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('turns warning, chimes once and shows a toast when crossing one minute', async () => {
    unlock();
    await act(() => Promise.resolve());
    renderPill(62);
    expect(timer().className).not.toContain('bg-warning-soft');

    advance(2_000);
    expect(timer().textContent).toBe('1:00');
    expect(timer().className).toContain('bg-warning-soft');
    expect(timer().className).toContain('text-warning-text');
    expect(timer().className).toContain('border-warning-border');
    expect(FakeAudio.plays).toBe(1);
    expect(toast).toHaveBeenCalledExactlyOnceWith('1 minute left');

    advance(10_000);
    expect(timer().textContent).toBe('0:50');
    expect(FakeAudio.plays).toBe(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('respects mute', async () => {
    localStorage.setItem('gr_mute', '1');
    unlock();
    await act(() => Promise.resolve());
    renderPill(61);
    advance(1_000);
    expect(FakeAudio.plays).toBe(0);
    expect(toast).toHaveBeenCalledWith('1 minute left');
  });

  it('warns without sound when the page loads under one minute', () => {
    renderPill(48);
    expect(timer().textContent).toBe('0:48');
    expect(timer().className).toContain('bg-warning-soft');
    expect(FakeAudio.plays).toBe(0);
    expect(toast).toHaveBeenCalledExactlyOnceWith('1 minute left');
  });

  it('speaks only at 5 minutes, 1 minute and 0', () => {
    const { onExpire } = renderPill(302);
    expect(announced()).toBe('');
    advance(1_000);
    expect(announced()).toBe('');
    advance(1_000);
    expect(announced()).toBe('5 minutes left');
    advance(30_000);
    expect(announced()).toBe('5 minutes left');
    advance(210_000);
    expect(announced()).toBe('1 minute left');
    advance(59_000);
    expect(announced()).toBe('1 minute left');
    expect(onExpire).not.toHaveBeenCalled();
    advance(1_000);
    expect(timer().textContent).toBe('0:00');
    expect(announced()).toBe('Time’s up');
    expect(onExpire).toHaveBeenCalledTimes(1);
    advance(5_000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('keeps the announcer out of the timer, which is not live itself', () => {
    renderPill(100);
    const region = screen.getByTestId('timer-announcer');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(timer().contains(region)).toBe(false);
    expect(timer().getAttribute('aria-live')).toBeNull();
  });

  it('expires straight away when loaded at zero', () => {
    const { onExpire } = renderPill(0);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('stays frozen at the time left when paused, then counts on from there', () => {
    const clock = createServerClock();
    const onExpire = vi.fn();
    const deadlineAt = START + 120_000;
    const view = render(
      <TimerPill deadlineAt={deadlineAt} clock={clock} onExpire={onExpire} pausedAt={null} />,
    );
    advance(30_000);
    expect(timer().textContent).toBe('1:30');

    // Paused at 1:30 left. Time passes, the pill doesn't move, nothing expires.
    view.rerender(
      <TimerPill
        deadlineAt={deadlineAt}
        clock={clock}
        onExpire={onExpire}
        pausedAt={START + 30_000}
      />,
    );
    expect(timer().textContent).toBe('1:30');
    advance(300_000);
    expect(timer().textContent).toBe('1:30');
    expect(onExpire).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();

    // Resumed after 5 minutes: the deadline moved by the pause.
    view.rerender(
      <TimerPill
        deadlineAt={deadlineAt + 300_000}
        clock={clock}
        onExpire={onExpire}
        pausedAt={null}
      />,
    );
    expect(timer().textContent).toBe('1:30');
    advance(1_000);
    expect(timer().textContent).toBe('1:29');
  });

  describe('after it expired', () => {
    /** Expired at 0 with the submit under way, then changed by the props given. */
    function expiredPill() {
      const onExpire = vi.fn();
      const clock = createServerClock();
      const pill = (props: Partial<ComponentProps<typeof TimerPill>> = {}) => (
        <TimerPill deadlineAt={START + 2_000} clock={clock} onExpire={onExpire} {...props} />
      );
      const view = render(pill());
      advance(2_000);
      expect(onExpire).toHaveBeenCalledTimes(1);
      view.rerender(pill({ submitting: true }));
      advance(5_000);
      expect(onExpire).toHaveBeenCalledTimes(1);
      const change = (props: Parameters<typeof pill>[0]) => view.rerender(pill(props));
      return { onExpire, change };
    }

    it('expires a second time when there was time left again', () => {
      const { onExpire, change } = expiredPill();
      change({ deadlineAt: START + 17_000 });
      expect(timer().textContent).toBe('0:10');
      advance(9_000);
      expect(onExpire).toHaveBeenCalledTimes(1);
      advance(1_000);
      expect(onExpire).toHaveBeenCalledTimes(2);
    });

    it('never expires while paused, but at once when the resume leaves no time', () => {
      const { onExpire, change } = expiredPill();
      change({ pausedAt: START + 2_000 });
      advance(60_000);
      expect(timer().textContent).toBe('0:00');
      expect(onExpire).toHaveBeenCalledTimes(1);
      change({ pausedAt: null });
      expect(onExpire).toHaveBeenCalledTimes(2);
    });
  });

  it('shows the frozen time of a session that loads paused', () => {
    render(
      <TimerPill
        deadlineAt={START + 600_000}
        clock={createServerClock()}
        onExpire={vi.fn()}
        pausedAt={START - 60_000}
      />,
    );
    expect(timer().textContent).toBe('11:00');
    advance(10_000);
    expect(timer().textContent).toBe('11:00');
  });
});

describe('StaticTimerPill', () => {
  it('shows a fixed time without a clock', () => {
    render(<StaticTimerPill seconds={900} />);
    expect(timer().textContent).toBe('15:00');
    advance(5_000);
    expect(timer().textContent).toBe('15:00');
  });
});
