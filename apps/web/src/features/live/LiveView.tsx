'use client';

import type { LiveSession } from '@gradify/shared';
import { SearchX } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConnectionBanner } from '@/components/common/ConnectionBanner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { shortDateTime } from '@/features/sessions/sessionDisplay';
import { formatTime } from '@/lib/format';
import { LiveLobby } from './LiveLobby';
import { CancelSession, LiveControls, LiveEndedBanner, LiveStats } from './LiveRunning';
import { LIVE } from './messages';
import { RosterTable } from './RosterTable';
import { useLiveSession } from './useLiveSession';

/** States in which students can still join, so the code and QR code are worth showing. */
const JOINABLE: ReadonlySet<LiveSession['state']> = new Set(['lobby', 'scheduled', 'open']);
/** Nobody has started the exam yet, so nobody can be flagged. */
const NOT_STARTED: ReadonlySet<LiveSession['state']> = new Set(['lobby', 'scheduled']);
/** A live exam under way: the stat row and Pause / End exam now. */
const UNDER_WAY: ReadonlySet<LiveSession['state']> = new Set(['running', 'paused']);

/** What the header says last: "Live classroom", or a scheduled exam's window. */
function aboutOf({ mode, state, opensAt, closesAt }: LiveSession, now: Date): string {
  if (mode === 'live') return LIVE.page;
  const time = (ms: number) => shortDateTime(new Date(ms).toISOString(), now);
  if (state === 'scheduled' && opensAt !== null) return LIVE.scheduled.opens(time(opensAt));
  if (state === 'open' && closesAt !== null) return LIVE.scheduled.openUntil(time(closesAt));
  return LIVE.scheduled.ended;
}

function Loading() {
  return (
    <div role="status" className="flex flex-col gap-4 px-4 py-8 md:px-8 md:py-12">
      <span className="sr-only">{LIVE.loading}</span>
      <Skeleton className="h-6 w-2/3 max-w-[420px]" />
      <Skeleton className="h-16 w-3/4 max-w-[560px] md:h-[120px]" />
      <Skeleton className="h-12 w-48" />
      <Skeleton className="mt-6 h-[240px] rounded-card" />
    </div>
  );
}

/** The live classroom of one session (DESIGN-NOTES 2.2 row 15 and 4.7): Lobby, then Running. */
export function LiveView({ sessionId }: { sessionId: string }) {
  const live = useLiveSession(sessionId);
  const { session, counts } = live;
  const isReady = live.status === 'ready' && session && counts;
  const isLive = session?.mode === 'live';
  const isUnderWay = isLive && UNDER_WAY.has(session.state);
  /** A scheduled exam can be ended early while its window is open. */
  const canEnd = isUnderWay || (session?.mode === 'scheduled' && session.state === 'open');
  /** A Start, Pause or Resume that failed. End and Cancel show theirs in their dialog. */
  const [commandError, setCommandError] = useState<string | null>(null);

  const start = async () => {
    setCommandError(null);
    setCommandError(await live.send('start'));
  };

  /** The row menu's "Let them continue on another device". */
  const allowRejoin = async (participantId: string) => {
    const name = live.roster.find((row) => row.participantId === participantId)?.name ?? '';
    const result = await live.allowRejoin(participantId);
    if (result.ok) toast.success(LIVE.rejoin.allowed(name, formatTime(result.until)));
    else toast.error(result.error);
  };

  return (
    <>
      <FocusHeader
        title={session?.examTitle ?? LIVE.page}
        subtitle={
          session
            ? LIVE.meta(
                session.questionCount,
                Math.round(session.timeLimitSec / 60),
                aboutOf(session, new Date(live.clock.now())),
              )
            : undefined
        }
      >
        {/* Scheduled sessions open by themselves. */}
        {isLive && session.state === 'lobby' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <CancelSession pending={live.pending} send={live.send} />
            <Button
              onClick={() => void start()}
              disabled={live.pending !== null}
              aria-busy={live.pending === 'start'}
            >
              {LIVE.start}
            </Button>
          </div>
        )}
        {canEnd && (
          <LiveControls
            session={session}
            pending={live.pending}
            send={live.send}
            onError={setCommandError}
          />
        )}
      </FocusHeader>
      <main className="w-full">
        <ConnectionBanner
          connected={live.connected}
          // Connected but not up to date: the watch is being sent again.
          restarting={live.restarting || (live.connected && live.isStale)}
          onRetry={live.retryNow}
          className="mx-4 mt-4 md:mx-8"
        />
        {commandError && session?.state !== 'ended' && (
          <p
            role="alert"
            className="mx-4 mt-4 rounded-option border border-danger-border bg-danger-soft px-4 py-3 text-body font-medium break-words text-danger-text md:mx-8"
          >
            {commandError}
          </p>
        )}
        {isReady ? (
          <>
            {JOINABLE.has(session.state) && <LiveLobby session={session} counts={counts} />}
            {isUnderWay && <LiveStats session={session} counts={counts} clock={live.clock} />}
            {session.state === 'ended' && <LiveEndedBanner sessionId={session.id} />}
            <RosterTable
              title={JOINABLE.has(session.state) ? LIVE.roster.title : LIVE.roster.runningTitle}
              rows={live.roster}
              hasEnded={session.state === 'ended'}
              hasStarted={!NOT_STARTED.has(session.state)}
              onAllowRejoin={session.state === 'ended' ? undefined : (id) => void allowRejoin(id)}
            />
          </>
        ) : live.status === 'not-found' ? (
          <EmptyState
            icon={SearchX}
            title={LIVE.notFound.title}
            description={LIVE.notFound.body}
            className="py-16"
          />
        ) : live.status === 'error' ? (
          <div className="px-4 py-8 md:px-8">
            <LoadError title={LIVE.loadFailed} message={live.error ?? ''} onRetry={live.retry} />
          </div>
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}
