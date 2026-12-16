/**
 * Deadline maths. The server calls these with its own clock; clients only display the result.
 * Times are epoch milliseconds, limits are seconds.
 */

/** Live: everyone shares the end time set when the teacher presses Start. */
export function liveDeadline(startedAt: number, timeLimitSec: number): number {
  return startedAt + timeLimitSec * 1_000;
}

/** Scheduled: each student gets the full time limit, but never past the closing time. */
export function scheduledDeadline(
  startedAt: number,
  timeLimitSec: number,
  closesAt: number,
): number {
  return Math.min(startedAt + timeLimitSec * 1_000, closesAt);
}

export interface SessionClock {
  endsAt: number;
  /** Null while the clock runs. */
  pausedAt: number | null;
  pausedTotalSec: number;
}

/** A second pause keeps the first one's time. */
export function pauseClock(clock: SessionClock, now: number): SessionClock {
  return { ...clock, pausedAt: clock.pausedAt ?? now };
}

/**
 * Gives back the time the pause took. Add `shiftMs` to the deadline of every open attempt too,
 * in the same transaction. Does nothing when the clock isn't paused.
 */
export function resumeClock(
  clock: SessionClock,
  now: number,
): { clock: SessionClock; shiftMs: number } {
  // Not below 0: a correction of the server's clock must not take time from students.
  const shiftMs = clock.pausedAt === null ? 0 : Math.max(0, now - clock.pausedAt);
  return {
    clock: {
      endsAt: clock.endsAt + shiftMs,
      pausedAt: null,
      pausedTotalSec: clock.pausedTotalSec + Math.round(shiftMs / 1_000),
    },
    shiftMs,
  };
}

export interface AttemptClock {
  deadlineAt: number;
  /** The session's `pausedAt`: an attempt's deadline only moves on resume. */
  pausedAt: number | null;
}

/** Never below 0. Stands still during a pause. */
export function timeLeftMs({ deadlineAt, pausedAt }: AttemptClock, now: number): number {
  return Math.max(0, deadlineAt - (pausedAt ?? now));
}

/** Whether saves are refused and the attempt must be submitted. Never becomes true in a pause. */
export function isPastDeadline(
  { deadlineAt, pausedAt }: AttemptClock,
  graceSec: number,
  now: number,
): boolean {
  return (pausedAt ?? now) > deadlineAt + graceSec * 1_000;
}
