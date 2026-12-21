'use client';

import { SESSION_TABS, type SessionListItem, type SessionTab } from '@gradify/shared';
import { CalendarClock, History, Plus, Radio } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { messageOf } from '@/features/auth/formErrors';
import type { ServerClock } from '@/features/exam/useServerClock';
import { useSessions } from './api';
import { LiveNowBanners } from './LiveNowBanner';
import { SESSIONS } from './messages';
import { groupSessions } from './sessionDisplay';
import { SessionsTable } from './SessionsTable';
import { useSessionUpdates } from './useSessionUpdates';

const isTab = (value: string | null): value is SessionTab =>
  (SESSION_TABS as readonly (string | null)[]).includes(value);

const EMPTY_ICONS = { live: Radio, upcoming: CalendarClock, past: History } as const;

/**
 * Live and scheduled sessions (DESIGN-NOTES 2.2 row 14): `?tab=live|upcoming|past`. Without a
 * tab it opens on Live now when something is live, else Upcoming, and stays there as sessions
 * move between tabs.
 */
export function SessionsScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const sessions = useSessions();
  const clock = useSessionUpdates();
  const groups = sessions.data ? groupSessions(sessions.data.sessions) : null;

  // Chosen once, from the first list.
  const [fallback, setFallback] = useState<SessionTab | null>(null);
  if (fallback === null && groups) setFallback(groups.live.length > 0 ? 'live' : 'upcoming');
  const requested = params.get('tab');
  const tab: SessionTab = isTab(requested) ? requested : (fallback ?? 'live');

  return (
    <PageContainer>
      <PageHeader title={SESSIONS.title} eyebrow={SESSIONS.section}>
        <NewExamButton />
      </PageHeader>
      <Tabs
        value={tab}
        onValueChange={(next) => router.replace(`/sessions?tab=${next}`, { scroll: false })}
        className="flex flex-col gap-[22px]"
      >
        <TabsList aria-label={SESSIONS.tabsLabel}>
          {SESSION_TABS.map((id) => (
            <TabsTrigger key={id} value={id}>
              {SESSIONS.tabs[id](groups && id !== 'past' ? groups[id].length : null)}
            </TabsTrigger>
          ))}
        </TabsList>
        {SESSION_TABS.map((id) => (
          <TabsContent key={id} value={id} className="flex flex-col gap-[22px] pt-0">
            {groups ? (
              <TabBody tab={id} sessions={groups[id]} clock={clock} />
            ) : (
              <section className="overflow-hidden rounded-card border bg-card">
                {sessions.isError ? (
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
          </TabsContent>
        ))}
      </Tabs>
    </PageContainer>
  );
}

interface TabBodyProps {
  tab: SessionTab;
  sessions: SessionListItem[];
  clock: ServerClock;
}

function TabBody({ tab, sessions, clock }: TabBodyProps) {
  if (sessions.length === 0) {
    const { title, description } = SESSIONS.empty[tab];
    return (
      <section className="rounded-card border bg-card">
        <EmptyState icon={EMPTY_ICONS[tab]} title={title} description={description}>
          {tab !== 'past' && <NewExamButton />}
        </EmptyState>
      </section>
    );
  }
  return (
    <>
      {tab === 'live' && <LiveNowBanners sessions={sessions} variant="sessions" clock={clock} />}
      <section className="overflow-hidden rounded-card border bg-card">
        <SessionsTable sessions={sessions} />
      </section>
    </>
  );
}

function NewExamButton() {
  return (
    <Button asChild>
      <Link href="/exams/new">
        <Plus aria-hidden="true" />
        {SESSIONS.newExam}
      </Link>
    </Button>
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
