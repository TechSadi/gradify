'use client';

import type { UserDTO } from '@gradify/shared';
import { useState } from 'react';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { messageOf } from '@/features/auth/formErrors';
import { useExams } from '@/features/exams/api';
import { filterExams } from '@/features/exams/examDisplay';
import { ExamsEmpty } from '@/features/exams/ExamsEmpty';
import { ExamTabs } from '@/features/exams/ExamTabs';
import { EXAM_TABS, EXAMS, type ExamTab } from '@/features/exams/messages';
import { NewExamButtons } from '@/features/exams/NewExamButtons';
import { useSessions } from '@/features/sessions/api';
import { LiveNowBanners } from '@/features/sessions/LiveNowBanner';
import { groupSessions } from '@/features/sessions/sessionDisplay';
import { useSessionUpdates } from '@/features/sessions/useSessionUpdates';
import { useAuth } from '@/lib/auth/useAuth';
import { ExamsTable } from './ExamsTable';
import { formatToday, greetingFor } from './greeting';
import { DASHBOARD } from './messages';
import { StatCards } from './StatCards';

/** /dashboard for the signed-in teacher. The shell renders pages only when signed in. */
export function Dashboard() {
  const { user } = useAuth();
  return user ? <DashboardScreen user={user} /> : null;
}

/**
 * Overview (DESIGN-NOTES 2.2 row 8): one LIVE NOW banner per live session. The numbers and the
 * banners follow sessions as they start and end.
 */
export function DashboardScreen({ user }: { user: UserDTO }) {
  // Teacher pages render in the browser only (the shell waits for the session), so the
  // browser's clock is safe to read here.
  const now = new Date();

  return (
    <PageContainer>
      <PageHeader title={greetingFor(user.name, now)} eyebrow={formatToday(now)} size="lg">
        <NewExamButtons />
      </PageHeader>
      <StatCards />
      <LiveSessions />
      <ExamsSection />
    </PageContainer>
  );
}

function LiveSessions() {
  const clock = useSessionUpdates();
  const sessions = useSessions();
  if (!sessions.data) return null;
  const { live } = groupSessions(sessions.data.sessions);
  return <LiveNowBanners sessions={live} variant="dashboard" clock={clock} />;
}

function ExamsSection() {
  const exams = useExams();
  const [tab, setTab] = useState<ExamTab>('all');

  const contentOf = (id: ExamTab) => {
    if (!exams.data) {
      return exams.isError ? (
        <LoadError
          title={EXAMS.loadFailed}
          message={messageOf(exams.error)}
          onRetry={() => void exams.refetch()}
        />
      ) : (
        <LoadingRows />
      );
    }
    const shown = filterExams(exams.data, id);
    if (shown.length > 0) return <ExamsTable exams={shown} />;
    return <ExamsEmpty reason={exams.data.length === 0 ? 'none' : 'tab'} />;
  };

  return (
    <section
      aria-labelledby="dashboard-exams"
      className="overflow-hidden rounded-card border bg-card"
    >
      <Tabs value={tab} onValueChange={(value) => setTab(value as ExamTab)}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 md:px-[22px]">
          <h2 id="dashboard-exams" className="text-card-title">
            {DASHBOARD.examsTitle}
          </h2>
          <ExamTabs />
        </div>
        {EXAM_TABS.map(({ id }) => (
          <TabsContent key={id} value={id} className="pt-0">
            {contentOf(id)}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}

function LoadingRows() {
  return (
    <div className="flex flex-col gap-5 border-t px-[22px] py-5">
      <p role="status" className="sr-only">
        {EXAMS.loading}
      </p>
      {[1, 2, 3].map((key) => (
        <Skeleton key={key} className="h-9 w-full" />
      ))}
    </div>
  );
}
