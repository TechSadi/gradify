'use client';

import { ONE_MINUTE_WARNING_MS, TIMER_ANNOUNCE_AT_SEC } from '@gradify/shared';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { playOneMinute } from '@/lib/sound';
import { cn } from '@/lib/utils';
import { formatClock } from './clock';
import { STUDENT_EXAM } from './messages';
import { type ServerClock, secondsLeft, serverClock, useTimeLeft } from './useServerClock';

const WARNING_SEC = ONE_MINUTE_WARNING_MS / 1_000;

const ANNOUNCEMENTS: Record<(typeof TIMER_ANNOUNCE_AT_SEC)[number], string> = {
  300: STUDENT_EXAM.announce.fiveMinutes,
  60: STUDENT_EXAM.announce.oneMinute,
  0: STUDENT_EXAM.announce.timeUp,
};

/**
 * The screen-reader text: set only at 5 minutes, 1 minute and 0, so it changes three times at
 * most. A threshold already past on load stays silent, except the last minute, which warns.
 */
function announcementOf(seconds: number, loadedWith: number): string {
  if (seconds === 0) return ANNOUNCEMENTS[0];
  const threshold = [...TIMER_ANNOUNCE_AT_SEC]
    .sort((a, b) => a - b)
    .find((at) => at > 0 && seconds <= at);
  if (threshold === undefined) return '';
  if (loadedWith > threshold || threshold === WARNING_SEC) return ANNOUNCEMENTS[threshold];
  return '';
}

/** The pill itself: a dot and the time, warning-coloured in the last minute (DESIGN-NOTES 4.6). */
function Pill({ seconds }: { seconds: number }) {
  const isWarning = seconds <= WARNING_SEC;
  return (
    <div
      role="timer"
      aria-label={STUDENT_EXAM.timeLeft}
      className={cn(
        'flex h-[38px] shrink-0 items-center gap-2.5 rounded-full border px-4 text-[16px] font-bold tabular-nums transition-colors duration-150',
        isWarning
          ? 'border-warning-border bg-warning-soft text-warning-text'
          : 'bg-neutral-soft text-foreground',
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-[7px] rounded-full', isWarning ? 'bg-warning' : 'bg-live-dot')}
      />
      {formatClock(seconds)}
    </div>
  );
}

/** A time that doesn't move, for the teacher's preview. */
export function StaticTimerPill({ seconds }: { seconds: number }) {
  return <Pill seconds={seconds} />;
}

interface TimerPillProps {
  /** The server's deadline, in epoch ms. */
  deadlineAt: number;
  /** When the time is up: once, and again if that submit was called off (`submitting` is false). */
  onExpire: () => void;
  /** Set while the teacher has paused the session: the time stops at what was left then. */
  pausedAt?: number | null;
  /** A submit is under way: reaching 0 changes nothing. */
  submitting?: boolean;
  clock?: ServerClock;
}

/**
 * The live countdown. The only part of the exam that re-renders every second. At one minute it
 * turns warning-coloured, chimes once (unless muted) and shows a toast; screen readers hear it
 * only at 5 minutes, 1 minute and 0 (docs/ARCHITECTURE.md, The clock). While paused it stands
 * still and never expires.
 */
export function TimerPill({
  deadlineAt,
  onExpire,
  pausedAt = null,
  submitting = false,
  clock = serverClock,
}: TimerPillProps) {
  const ticking = useTimeLeft(pausedAt === null ? deadlineAt : null, clock);
  const seconds = pausedAt === null ? (ticking ?? 0) : secondsLeft(deadlineAt, pausedAt);
  // What the page loaded with, to tell a crossed threshold from one already past.
  const [loadedWith] = useState(seconds);
  const announcement = announcementOf(seconds, loadedWith);
  const previous = useRef<number | null>(null);
  const expired = useRef(false);
  const latestOnExpire = useRef(onExpire);
  useEffect(() => {
    latestOnExpire.current = onExpire;
  });

  useEffect(() => {
    const before = previous.current;
    previous.current = seconds;
    if (before === seconds) return;
    if (seconds > 0 && seconds <= WARNING_SEC && (before === null || before > WARNING_SEC)) {
      // Loaded in the last minute: warn straight away, without the chime.
      if (before !== null) playOneMinute();
      toast(STUDENT_EXAM.oneMinuteToast);
    }
  }, [seconds]);

  // Not only on the step to 0: a submit called off by a pause must come again even when the resume
  // leaves no time.
  const isTimeUp = seconds === 0 && pausedAt === null && !submitting;
  useEffect(() => {
    if (isTimeUp && !expired.current) latestOnExpire.current();
    expired.current = isTimeUp;
  }, [isTimeUp]);

  return (
    <>
      <Pill seconds={seconds} />
      <p data-testid="timer-announcer" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
