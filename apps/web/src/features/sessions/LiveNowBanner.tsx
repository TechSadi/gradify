'use client';

import type { SessionListItem } from '@gradify/shared';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { formatClock } from '@/features/exam/clock';
import { type ServerClock, secondsLeft, useTimeLeft } from '@/features/exam/useServerClock';
import { SESSIONS } from './messages';
import { bannerLine } from './sessionDisplay';

const { banner } = SESSIONS;

type Variant = 'sessions' | 'dashboard';

interface LiveNowBannersProps {
  /** The live sessions, in the order to show them. */
  sessions: SessionListItem[];
  /** The sessions page and the dashboard word the banner a little differently. */
  variant: Variant;
  /** The server's clock, for the dashboard's countdown. */
  clock: ServerClock;
}

/** One LIVE NOW banner per live session (docs/design: StyleCSessions, StyleCDashboard). */
export function LiveNowBanners({ sessions, variant, clock }: LiveNowBannersProps) {
  if (sessions.length === 0) return null;
  return (
    <ul aria-label={banner.listLabel} className="flex flex-col gap-3">
      {sessions.map((session) => (
        <li key={session.id}>
          <LiveNowBanner session={session} variant={variant} clock={clock} />
        </li>
      ))}
    </ul>
  );
}

interface LiveNowBannerProps {
  session: SessionListItem;
  variant: Variant;
  clock: ServerClock;
}

function LiveNowBanner({ session, variant, clock }: LiveNowBannerProps) {
  const isPaused = session.state === 'paused';
  const hasTimer =
    variant === 'dashboard' && session.endsAt !== null && (isPaused || session.state === 'running');
  const cta = variant === 'sessions' ? banner.sessionsCta : banner.dashboardCta;

  return (
    <Link
      href={`/sessions/${session.id}/live`}
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-4 rounded-card border border-sky-soft-border bg-sky-soft px-5 py-[18px] transition-colors duration-150 hover:border-sky md:px-6 md:py-5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-[18px] gap-y-2">
        <span className="inline-flex items-center gap-[7px] text-[12px] font-bold tracking-[0.08em] text-success-text">
          <LiveDot />
          {banner.live}
        </span>
        <div className="min-w-0">
          <p className="text-[16px] font-bold break-words">{session.examTitle}</p>
          <p className="mt-0.5 text-[13px] break-words text-foreground-sub">
            {bannerLine(session, variant, new Date())}
          </p>
        </div>
        {isPaused && (
          <Badge variant="amber" dot>
            {banner.paused}
          </Badge>
        )}
      </div>
      <div className="flex items-center gap-5">
        {hasTimer && session.endsAt && (
          <TimeLeft endsAt={session.endsAt} pausedAt={session.pausedAt} clock={clock} />
        )}
        <span className="flex h-11 items-center rounded-full border bg-card px-4 text-[14px] font-semibold whitespace-nowrap text-sky-text md:h-[38px]">
          {cta}
        </span>
      </div>
    </Link>
  );
}

/** The green dot. It pulses, except with reduced motion (DESIGN-NOTES 8). */
function LiveDot() {
  return (
    <span aria-hidden="true" className="relative flex size-2 shrink-0">
      <span
        data-testid="live-pulse"
        className="absolute inset-0 animate-ping rounded-full bg-live-dot opacity-60 motion-reduce:hidden"
      />
      <span className="relative size-2 rounded-full bg-live-dot ring-4 ring-live-dot/20" />
    </span>
  );
}

interface TimeLeftProps {
  endsAt: string;
  pausedAt: string | null;
  clock: ServerClock;
}

/** Counts down to the end, frozen at what was left while paused. */
function TimeLeft({ endsAt, pausedAt, clock }: TimeLeftProps) {
  const deadline = Date.parse(endsAt);
  const ticking = useTimeLeft(pausedAt === null ? deadline : null, clock);
  const seconds = pausedAt !== null ? secondsLeft(deadline, Date.parse(pausedAt)) : (ticking ?? 0);
  return (
    <span className="text-[26px] font-bold tracking-[-0.02em] tabular-nums">
      <span className="sr-only">{banner.timeLeft} </span>
      <span data-testid="banner-time-left">{formatClock(seconds)}</span>
    </span>
  );
}
