'use client';

import type { LiveSession } from '@gradify/shared';
import { SearchX } from 'lucide-react';
import { ConnectionBanner } from '@/components/common/ConnectionBanner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LiveLobby } from './LiveLobby';
import { LIVE } from './messages';
import { RosterTable } from './RosterTable';
import { useLiveSession } from './useLiveSession';

/** States in which students can still join, so the code and QR code are worth showing. */
const JOINABLE: ReadonlySet<LiveSession['state']> = new Set(['lobby', 'scheduled', 'open']);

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

/** The live classroom of one session (DESIGN-NOTES 2.2 row 15 and 4.7). Lobby state for now. */
export function LiveView({ sessionId }: { sessionId: string }) {
  const live = useLiveSession(sessionId);
  const { session, counts } = live;
  const isReady = live.status === 'ready' && session && counts;

  return (
    <>
      <FocusHeader
        title={session?.examTitle ?? LIVE.page}
        subtitle={
          session
            ? LIVE.meta(session.questionCount, Math.round(session.timeLimitSec / 60))
            : undefined
        }
      >
        {/* Wired in step 3.2 (session:start). Scheduled sessions open by themselves. */}
        {session?.mode === 'live' && session.state === 'lobby' && (
          <Button disabled>{LIVE.start}</Button>
        )}
      </FocusHeader>
      <main className="w-full">
        <ConnectionBanner connected={live.connected} className="mx-4 mt-4 block md:mx-8" />
        {isReady ? (
          <>
            {JOINABLE.has(session.state) && <LiveLobby session={session} counts={counts} />}
            <RosterTable title={LIVE.roster.title} rows={live.roster} />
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
