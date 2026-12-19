import { describe, expect, it } from 'vitest';
import {
  isPastDeadline,
  liveDeadline,
  pauseClock,
  resumeClock,
  scheduledDeadline,
  timeLeftMs,
} from './deadline';

const T = Date.UTC(2026, 11, 16, 9);
const MINUTE = 60_000;

describe('liveDeadline', () => {
  it('is the start plus the time limit', () => {
    expect(liveDeadline(T, 900)).toBe(T + 15 * MINUTE);
  });
});

describe('scheduledDeadline', () => {
  it.each([
    ['gives the full time when there is room', 60, 15],
    ['gives the full time when it ends exactly at closing', 15, 15],
    ['stops at the closing time', 10, 10],
  ])('%s', (_label, closesInMin, expectedMin) => {
    expect(scheduledDeadline(T, 900, T + closesInMin * MINUTE)).toBe(T + expectedMin * MINUTE);
  });
});

describe('pausing and resuming', () => {
  const running = { endsAt: T + 15 * MINUTE, pausedAt: null, pausedTotalSec: 0 };

  it('moves the end by the length of the pause', () => {
    const paused = pauseClock(running, T + 5 * MINUTE);
    expect(paused).toEqual({ ...running, pausedAt: T + 5 * MINUTE });
    expect(resumeClock(paused, T + 8 * MINUTE)).toEqual({
      clock: { endsAt: T + 18 * MINUTE, pausedAt: null, pausedTotalSec: 180 },
      shiftMs: 3 * MINUTE,
    });
  });

  it('adds up several pauses', () => {
    const first = resumeClock(pauseClock(running, T + MINUTE), T + 2 * MINUTE).clock;
    const second = resumeClock(pauseClock(first, T + 5 * MINUTE), T + 9 * MINUTE).clock;
    expect(second).toEqual({ endsAt: T + 20 * MINUTE, pausedAt: null, pausedTotalSec: 300 });
  });

  it('gives back every millisecond, though pausedTotalSec is in whole seconds', () => {
    const { clock, shiftMs } = resumeClock(pauseClock(running, T), T + 1_600);
    expect(shiftMs).toBe(1_600);
    expect(clock.endsAt).toBe(running.endsAt + 1_600);
    expect(clock.pausedTotalSec).toBe(2);
  });

  it('keeps the first pause when pausing twice', () => {
    const paused = pauseClock(running, T + MINUTE);
    expect(pauseClock(paused, T + 2 * MINUTE)).toEqual(paused);
  });

  it('changes nothing when resuming a running clock', () => {
    expect(resumeClock(running, T + MINUTE)).toEqual({ clock: running, shiftMs: 0 });
  });

  it('never takes time away if the server clock steps back', () => {
    const { clock, shiftMs } = resumeClock(pauseClock(running, T + MINUTE), T);
    expect(shiftMs).toBe(0);
    expect(clock).toEqual(running);
  });

  it('gives a student who joins during a pause the same time left as everyone', () => {
    const paused = pauseClock(running, T + 5 * MINUTE);
    const { clock, shiftMs } = resumeClock(paused, T + 8 * MINUTE);
    const lateDeadline = paused.endsAt + shiftMs;
    expect(lateDeadline).toBe(clock.endsAt);
    expect(timeLeftMs({ deadlineAt: lateDeadline, pausedAt: null }, T + 8 * MINUTE)).toBe(
      10 * MINUTE,
    );
  });
});

describe('timeLeftMs', () => {
  it.each([
    [0, 1_000],
    [999, 1],
    [1_000, 0],
    [5_000, 0],
  ])('after %i ms of a 1 s deadline, %i ms are left', (elapsed, left) => {
    expect(timeLeftMs({ deadlineAt: T + 1_000, pausedAt: null }, T + elapsed)).toBe(left);
  });

  it('is frozen during a pause', () => {
    const clock = { deadlineAt: T + 10 * MINUTE, pausedAt: T + 4 * MINUTE };
    expect(timeLeftMs(clock, T + 60 * MINUTE)).toBe(6 * MINUTE);
  });
});

describe('isPastDeadline', () => {
  const clock = { deadlineAt: T, pausedAt: null };

  it.each([
    [0, false],
    [5_000, false],
    [5_001, true],
  ])('%i ms after the deadline with 5 s of grace: %s', (late, expected) => {
    expect(isPastDeadline(clock, 5, T + late)).toBe(expected);
  });

  it('allows nothing after the deadline without grace', () => {
    expect(isPastDeadline(clock, 0, T)).toBe(false);
    expect(isPastDeadline(clock, 0, T + 1)).toBe(true);
  });

  it('never passes during a pause, however long', () => {
    expect(isPastDeadline({ deadlineAt: T, pausedAt: T - 1 }, 0, T + 60 * MINUTE)).toBe(false);
  });
});
