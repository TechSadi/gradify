'use client';

import type { SessionResults } from '@gradify/shared';
import { ChartNoAxesColumn, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { StatusPill } from '@/components/common/StatusPill';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { ExportButtons } from '@/features/exports/ExportButtons';
import { SUBMISSIONS } from '@/features/submissions/messages';
import { ApiError } from '@/lib/api';
import { useSessionResults } from './api';
import { isUnderWay, subtitleOf } from './format';
import { HardestQuestions } from './HardestQuestions';
import { RESULTS } from './messages';
import { ResultsStats } from './ResultsStats';
import { type ResultsTab, ResultsTabs } from './ResultsTabs';
import { QuestionsTab } from './QuestionsTab';
import { ScoreDistribution } from './ScoreDistribution';
import { SessionTrends } from './SessionTrends';
import { StudentsTab } from './StudentsTab';
import { useResultsLiveUpdates } from './useResultsLiveUpdates';

/** Another teacher's session, or an id that can't be one. */
const isNotFound = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_ERROR');

/** The page's column: 16 px from the edges on phones, 32 px on wider screens. */
const COLUMN = 'mx-auto flex w-full max-w-[1180px] flex-col gap-[18px] px-4 pt-6 pb-12 md:px-8';

function Loading() {
  return (
    <div role="status" className={COLUMN}>
      <span className="sr-only">{RESULTS.loading}</span>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-[88px] rounded-option" />
        ))}
      </div>
      <Skeleton className="h-[320px] rounded-card" />
    </div>
  );
}

function NoSubmissions() {
  return (
    <EmptyState
      icon={ChartNoAxesColumn}
      title={RESULTS.empty.title}
      description={RESULTS.empty.body}
      className="rounded-card border bg-card py-14"
    />
  );
}

function Overview({ results }: { results: SessionResults }) {
  return (
    <div className="flex flex-col gap-[18px]">
      {results.summary.submitted === 0 ? (
        <NoSubmissions />
      ) : (
        <div className="flex flex-wrap gap-[18px]">
          <ScoreDistribution distribution={results.distribution} />
          <HardestQuestions questions={results.questions} />
        </div>
      )}
      <SessionTrends sessionId={results.session.id} />
    </div>
  );
}

/**
 * Results and analytics of one session (DESIGN-NOTES 2.2 row 16): the stats above the
 * Overview / Questions / Students tabs. Aggregates only: the Students tab lists scores, never
 * answers. While the session runs, the numbers
 * follow the roster (useResultsLiveUpdates).
 */
export function ResultsView({ sessionId }: { sessionId: string }) {
  const results = useSessionResults(sessionId);
  const { data } = results;
  const underWay = data ? isUnderWay(data.session) : false;
  const [tab, setTab] = useState<ResultsTab>('overview');
  useResultsLiveUpdates(sessionId, underWay, data?.summary.submitted, data?.summary.participants);

  if (!data) {
    return (
      <>
        <FocusHeader title={RESULTS.page} />
        <main className="w-full">
          {results.isError && isNotFound(results.error) ? (
            <EmptyState
              icon={SearchX}
              title={RESULTS.notFound.title}
              description={RESULTS.notFound.body}
              className="py-16"
            />
          ) : results.isError ? (
            <div className="px-4 py-8 md:px-8">
              <LoadError
                title={RESULTS.loadFailed}
                message={results.error.message}
                onRetry={() => void results.refetch()}
              />
            </div>
          ) : (
            <Loading />
          )}
        </main>
      </>
    );
  }

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as ResultsTab)}>
      <FocusHeader
        title={data.session.examTitle}
        subtitle={subtitleOf(data.session, new Date())}
        status={underWay ? <StatusPill status="live" /> : undefined}
        tabs={<ResultsTabs />}
      >
        <Button asChild variant="secondary" size="sm">
          <Link href={`/sessions/${sessionId}/submissions`}>{SUBMISSIONS.page}</Link>
        </Button>
        <ExportButtons sessionId={sessionId} />
      </FocusHeader>
      <main className={COLUMN}>
        <ResultsStats summary={data.summary} />
        <TabsContent value="overview" className="pt-0">
          <Overview results={data} />
        </TabsContent>
        <TabsContent value="questions" className="pt-0">
          {data.summary.submitted === 0 ? (
            <NoSubmissions />
          ) : (
            <QuestionsTab questions={data.questions} />
          )}
        </TabsContent>
        <TabsContent value="students" className="pt-0">
          <StudentsTab sessionId={sessionId} />
        </TabsContent>
      </main>
    </Tabs>
  );
}
