'use client';

import { ChartColumn } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { messageOf } from '@/features/auth/formErrors';
import { useSessions } from '@/features/sessions/api';
import { SESSIONS } from '@/features/sessions/messages';
import { groupSessions } from '@/features/sessions/sessionDisplay';
import { SessionsTable } from '@/features/sessions/SessionsTable';
import { useSessionUpdates } from '@/features/sessions/useSessionUpdates';
import { ANALYTICS } from './messages';

/**
 * The analytics index (DESIGN-NOTES 2.2): every session that has started or ended, each linking
 * to its results, in the Sessions table styling. Sessions still waiting for their window are left
 * out. Running ones come first (newest first), then ended ones (latest ended first), as on the
 * Sessions tabs.
 */
export function AnalyticsScreen() {
  const sessions = useSessions();
  useSessionUpdates();
  const groups = sessions.data ? groupSessions(sessions.data.sessions) : null;
  const shown = groups ? [...groups.live, ...groups.past] : null;

  return (
    <PageContainer>
      <PageHeader title={ANALYTICS.title} />
      {shown && shown.length === 0 ? (
        <section className="rounded-card border bg-card">
          <EmptyState
            icon={ChartColumn}
            title={ANALYTICS.empty.title}
            description={ANALYTICS.empty.description}
          />
        </section>
      ) : (
        <section className="overflow-hidden rounded-card border bg-card">
          {shown ? (
            <SessionsTable sessions={shown} variant="analytics" />
          ) : sessions.isError ? (
            <LoadError
              title={SESSIONS.loadFailed}
              message={messageOf(sessions.error)}
              onRetry={() => void sessions.refetch()}
            />
          ) : (
            <LoadingRows />
          )}
        </section>
      )}
    </PageContainer>
  );
}

function LoadingRows() {
  return (
    <div className="flex flex-col gap-5 px-[22px] py-5">
      <p role="status" className="sr-only">
        {SESSIONS.loading}
      </p>
      {[1, 2, 3].map((key) => (
        <Skeleton key={key} className="h-9 w-full" />
      ))}
    </div>
  );
}
