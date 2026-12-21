'use client';

import type { LiveSession, SessionCounts } from '@gradify/shared';
import { CircleCheck, Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatClock } from '@/features/exam/clock';
import { type ServerClock, secondsLeft, useTimeLeft } from '@/features/exam/useServerClock';
import { LIVE } from './messages';
import type { LiveCommand } from './useLiveSession';

const { running: copy } = LIVE;

/**
 * The stat line's numbers (DESIGN-NOTES 4.7). Still working: students with an attempt in
 * progress, connected or not. Left the tab: students with a flag.
 */
export function runningStats(counts: SessionCounts) {
  const working = counts.answering + counts.disconnected;
  return {
    submitted: counts.submitted,
    working,
    total: counts.submitted + working,
    leftTab: counts.flagged,
  };
}

/** The big countdown. Frozen at what was left when the teacher paused. */
function TimeLeft({ session, clock }: { session: LiveSession; clock: ServerClock }) {
  const { endsAt, pausedAt } = session;
  const ticking = useTimeLeft(pausedAt === null ? endsAt : null, clock);
  const seconds =
    endsAt === null ? 0 : pausedAt !== null ? secondsLeft(endsAt, pausedAt) : (ticking ?? 0);
  return (
    <p
      data-testid="live-time-left"
      className="text-[44px] leading-tight font-extrabold tracking-[-0.03em] tabular-nums md:text-[60px]"
    >
      {formatClock(seconds)}
    </p>
  );
}

interface LiveStatsProps {
  session: LiveSession;
  counts: SessionCounts;
  clock: ServerClock;
}

/** The Running state's stat row: Time left, then "21 of 38 submitted" with its bar. */
export function LiveStats({ session, counts, clock }: LiveStatsProps) {
  const stats = runningStats(counts);
  const percent = stats.total > 0 ? Math.round((stats.submitted / stats.total) * 100) : 0;
  return (
    <div className="flex flex-wrap items-stretch gap-4 px-4 pt-6 md:gap-5 md:px-8 md:pt-7">
      <div className="min-w-0 flex-[1_1_240px] rounded-card border bg-card px-5 py-4 md:px-6 md:py-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[14px] font-medium text-muted-foreground">{copy.timeLeft}</span>
          {session.state === 'paused' && (
            <Badge variant="amber" dot>
              {copy.paused}
            </Badge>
          )}
        </div>
        <TimeLeft session={session} clock={clock} />
      </div>
      <div className="flex min-w-0 flex-[3_1_480px] flex-col justify-center gap-3.5 rounded-card border bg-card px-5 py-4 md:px-6 md:py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[16px]">
          <span data-testid="live-submitted" className="text-foreground-sub">
            <strong className="text-[28px] font-bold text-foreground tabular-nums">
              {stats.submitted.toLocaleString('en')}
            </strong>{' '}
            {copy.submittedOf(stats.total)}
          </span>
          <span className="text-muted-foreground">
            {copy.working(stats.working, stats.leftTab)}
          </span>
        </div>
        <div aria-hidden="true" className="h-3 rounded-full bg-track">
          <div
            className="h-3 rounded-full bg-success transition-[width] duration-150"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/** After the end, whoever ended it: the way to the results. */
export function LiveEndedBanner({ sessionId }: { sessionId: string }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="mx-4 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-card border bg-card px-5 py-4 md:mx-8 md:mt-7 md:px-6"
    >
      <div className="flex min-w-0 items-center gap-3">
        <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-success" />
        <h2 id={titleId} className="text-card-title">
          {LIVE.ended.title}
        </h2>
      </div>
      <Button asChild variant="secondary">
        <Link href={`/sessions/${sessionId}/results`}>{LIVE.ended.results}</Link>
      </Button>
    </section>
  );
}

interface LiveControlsProps {
  session: LiveSession;
  pending: LiveCommand | null;
  send: (command: LiveCommand) => Promise<string | null>;
  /** A Pause or Resume that failed, for the page's alert. */
  onError: (message: string | null) => void;
}

/**
 * The header's actions while the exam runs: Pause or Resume (live only; a scheduled exam has no
 * shared clock), and End exam now (red).
 */
export function LiveControls({ session, pending, send, onError }: LiveControlsProps) {
  const [isEnding, setIsEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const isPaused = session.state === 'paused';

  const toggle = async () => {
    onError(null);
    onError(await send(isPaused ? 'resume' : 'pause'));
  };

  const end = async () => {
    setEndError(null);
    const message = await send('end');
    if (message) {
      setEndError(message);
      // Keeps the dialog open.
      throw new Error(message);
    }
    setIsEnding(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {session.mode === 'live' && (
        <Button
          variant="secondary"
          onClick={() => void toggle()}
          disabled={pending !== null}
          aria-busy={pending === 'pause' || pending === 'resume'}
        >
          {isPaused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          {isPaused ? copy.resume : copy.pause}
        </Button>
      )}
      <ConfirmDialog
        open={isEnding}
        onOpenChange={(open) => {
          setIsEnding(open);
          if (!open) setEndError(null);
        }}
        trigger={
          <Button variant="danger" disabled={pending !== null && pending !== 'end'}>
            {copy.end}
          </Button>
        }
        title={LIVE.endDialog.title}
        description={LIVE.endDialog.body}
        confirmLabel={LIVE.endDialog.confirm}
        variant="danger"
        error={
          endError && (
            <p role="alert" className="text-body font-medium break-words text-danger-text">
              {endError}
            </p>
          )
        }
        onConfirm={end}
      />
    </div>
  );
}
