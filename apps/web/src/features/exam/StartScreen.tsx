'use client';

import type { StudentSessionInfo } from '@gradify/shared';
import { Clock, LoaderCircle, ShieldAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/features/auth/FormAlert';
import { JoinCard } from '@/features/join/JoinCard';
import { formatOpensAt } from '@/features/join/JoinErrorCard';
import { unlock } from '@/lib/sound';
import { STUDENT_EXAM } from './messages';

const TIME = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "closes at 14:30" today, "closes on Friday 12 December at 14:30" another day. */
function closingOf(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toDateString() === new Date().toDateString()) {
    return STUDENT_EXAM.start.closesAt(TIME.format(date));
  }
  const dayAndTime = formatOpensAt(iso);
  return dayAndTime ? STUDENT_EXAM.start.closesOn(dayAndTime) : null;
}

interface StartScreenProps {
  info: StudentSessionInfo;
  onStart: () => void;
  starting: boolean;
  /** Why the last start failed, safe to show. */
  error: string | null;
}

/** Before a scheduled exam: what to expect, then Start exam (docs/ARCHITECTURE.md, Start). */
export function StartScreen({ info, onStart, starting, error }: StartScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const minutes = Math.ceil(info.timeLimitSec / 60);
  const closing = closingOf(info.closesAt);
  const timeLine = [STUDENT_EXAM.start.timeLimit(minutes), closing].filter(Boolean).join(' · ');

  return (
    <JoinCard>
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-[22px] leading-tight font-extrabold tracking-[-0.02em] break-words outline-none md:text-[26px]"
      >
        {info.examTitle}
      </h1>
      <p className="mt-2 flex items-center gap-2 text-[15px] text-foreground-sub">
        <Clock aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 break-words">{timeLine}</span>
      </p>

      {info.instructions && (
        <section className="mt-6">
          <h2 className="mb-2 text-label text-muted-foreground uppercase">
            {STUDENT_EXAM.start.instructions}
          </h2>
          <p className="rounded-input border bg-surface px-4 py-3.5 text-[15px] leading-[1.6] break-words whitespace-pre-line">
            {info.instructions}
          </p>
        </section>
      )}

      {info.monitoring !== 'off' && (
        <p className="mt-5 flex items-start gap-2.5 rounded-input bg-info-soft px-4 py-3 text-[14px] text-info-text">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {STUDENT_EXAM.monitored}
        </p>
      )}

      {error && (
        <div className="mt-5">
          <FormAlert>{error}</FormAlert>
        </div>
      )}

      <div className="mt-7 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[13px] text-muted-foreground">{STUDENT_EXAM.start.timerNote}</p>
        <Button
          type="button"
          size="lg"
          disabled={starting}
          aria-busy={starting}
          onClick={() => {
            // Inside the click, so the browser allows the one-minute chime later.
            unlock();
            onStart();
          }}
          className="h-[52px] px-[30px] md:h-[52px]"
        >
          {starting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
          {STUDENT_EXAM.start.action}
        </Button>
      </div>
    </JoinCard>
  );
}
