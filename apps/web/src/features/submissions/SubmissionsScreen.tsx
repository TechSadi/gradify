'use client';

import type { StudentRow } from '@gradify/shared';
import { Search, SearchX, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { PageContainer } from '@/components/layout/PageContainer';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ExportButtons } from '@/features/exports/ExportButtons';
import { LIVE } from '@/features/live/messages';
import { useSessionResults, useSessionStudents } from '@/features/results/api';
import { isUnderWay } from '@/features/results/format';
import { useResultsLiveUpdates } from '@/features/results/useResultsLiveUpdates';
import { ApiError } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { SUBMISSIONS } from './messages';
import { StudentDetailsDialog } from './StudentDetailsDialog';
import { gridOf, ROW, SubmissionRow } from './SubmissionRow';
import { useAllowRejoin } from './useAllowRejoin';

type Filter = 'all' | 'flagged' | 'clean';
const FILTERS: readonly Filter[] = ['all', 'flagged', 'clean'];

/** The address parameter of the open pop-up. */
const STUDENT_PARAM = 'student';

/** Another teacher's session, or an id that can't be one. */
const isNotFound = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_ERROR');

/** A browser without full screen is not a flag. */
const isFlagged = (student: StudentRow) => student.flagCount > 0;

function filterStudents(students: readonly StudentRow[], filter: Filter, search: string) {
  const needle = search.trim().toLocaleLowerCase();
  return students.filter(
    (student) =>
      (filter === 'all' || isFlagged(student) === (filter === 'flagged')) &&
      (needle === '' || student.name.toLocaleLowerCase().includes(needle)),
  );
}

/** The page's title row. The eyebrow links back to Analytics and to the session's results. */
function Header({ sessionId, examTitle }: { sessionId: string; examTitle: string | undefined }) {
  const link = 'inline-flex min-h-11 items-center hover:text-foreground hover:underline md:min-h-0';
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <nav
          aria-label={SUBMISSIONS.breadcrumb}
          className="text-[13px] font-medium break-words text-muted-foreground"
        >
          <Link href="/analytics" className={link}>
            {SUBMISSIONS.analytics}
          </Link>
          {examTitle !== undefined && (
            <>
              <span aria-hidden="true"> / </span>
              <Link href={`/sessions/${sessionId}/results`} className={link}>
                {examTitle}
              </Link>
            </>
          )}
        </nav>
        <h1 className="mt-1.5 text-page-title-sm md:text-[28px]">{SUBMISSIONS.page}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <ThemeToggle variant="square" className="max-md:hidden" />
        <ExportButtons sessionId={sessionId} look="plain" />
      </div>
    </header>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    // A 200 px basis, not flex-1 (basis 0): next to short tabs the field would otherwise shrink
    // below its padding and icon and push the page sideways on phones. It wraps instead.
    <label className="flex h-11 min-w-0 flex-[1_1_200px] items-center gap-2 rounded-full border bg-card px-3.5 text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring focus-within:outline-solid md:h-10 md:w-[240px] md:flex-none">
      <Search aria-hidden="true" className="size-4 shrink-0" />
      <input
        type="search"
        aria-label={SUBMISSIONS.search}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={SUBMISSIONS.search}
        className="h-full min-w-0 flex-1 bg-transparent text-body font-medium text-foreground outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

interface ListProps {
  students: StudentRow[];
  total: number;
  selected: string | null;
  hasMenu: boolean;
  onOpen: (participantId: string) => void;
  onAllowRejoin: (student: StudentRow) => void;
}

function SubmissionsList({ students, total, selected, hasMenu, onOpen, onAllowRejoin }: ListProps) {
  return (
    <section className="overflow-hidden rounded-card border bg-card">
      <div role="table" aria-label={SUBMISSIONS.list}>
        <div role="rowgroup">
          <div
            role="row"
            className={cn(
              ROW,
              gridOf(hasMenu),
              'bg-surface py-2.5 text-meta font-semibold text-foreground-sub',
            )}
          >
            <span role="columnheader">{SUBMISSIONS.columns.student}</span>
            <span role="columnheader">{SUBMISSIONS.columns.score}</span>
            <span role="columnheader">{SUBMISSIONS.columns.monitoring}</span>
            <span role="columnheader" className="max-md:hidden">
              <span className="sr-only">{SUBMISSIONS.columns.details}</span>
            </span>
            {hasMenu && (
              <span role="columnheader">
                <span className="sr-only">{SUBMISSIONS.columns.actions}</span>
              </span>
            )}
          </div>
        </div>
        <div role="rowgroup">
          {students.map((student) => (
            <SubmissionRow
              key={student.participantId}
              student={student}
              isSelected={student.participantId === selected}
              onOpen={() => onOpen(student.participantId)}
              hasMenu={hasMenu}
              onAllowRejoin={() => onAllowRejoin(student)}
            />
          ))}
        </div>
      </div>
      {students.length === 0 && (
        <p className="border-t px-5 py-10 text-center text-body text-foreground-sub">
          {SUBMISSIONS.noMatch}
        </p>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t px-3.5 py-3 text-[13px] text-muted-foreground md:px-5">
        <p>{SUBMISSIONS.footer(students.length, total)}</p>
        <p>{SUBMISSIONS.flagNote}</p>
      </div>
    </section>
  );
}

function Loading() {
  return (
    <div role="status">
      <span className="sr-only">{SUBMISSIONS.loading}</span>
      <Skeleton className="h-[420px] rounded-card" />
    </div>
  );
}

/**
 * Student submissions (DESIGN-NOTES 2.2 row 17 and 4.8): every student with their score and
 * monitoring flags, filtered and searched here. ?student=<participantId> opens their details in
 * a pop-up, straight from the address. Never their answers. While the session runs the list
 * follows the roster (useResultsLiveUpdates) and offers the row menu.
 */
export function SubmissionsScreen({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const results = useSessionResults(sessionId);
  const students = useSessionStudents(sessionId);
  const allowRejoin = useAllowRejoin(sessionId);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const session = results.data?.session;
  const underWay = session ? isUnderWay(session) : false;
  useResultsLiveUpdates(
    sessionId,
    underWay,
    results.data?.summary.submitted,
    results.data?.summary.participants,
  );

  const selected = searchParams.get(STUDENT_PARAM);
  const goTo = (participantId: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (participantId === null) params.delete(STUDENT_PARAM);
    else params.set(STUDENT_PARAM, participantId);
    const query = params.toString();
    const page = `/sessions/${sessionId}/submissions`;
    router.replace(query ? `${page}?${query}` : page, { scroll: false });
  };

  const letContinue = async (student: StudentRow) => {
    const result = await allowRejoin(student.participantId);
    if (result.ok) toast.success(LIVE.rejoin.allowed(student.name, formatTime(result.until)));
    else toast.error(result.error);
  };

  if (
    (results.isError && isNotFound(results.error)) ||
    (students.isError && isNotFound(students.error))
  ) {
    return (
      <PageContainer>
        <Header sessionId={sessionId} examTitle={undefined} />
        <EmptyState
          icon={SearchX}
          title={SUBMISSIONS.notFound.title}
          description={SUBMISSIONS.notFound.body}
          className="rounded-card border bg-card py-14"
        />
      </PageContainer>
    );
  }

  const all = students.data?.students ?? [];
  const flagged = all.filter(isFlagged).length;
  const shown = filterStudents(all, filter, search);
  const labels: Record<Filter, string> = {
    all: SUBMISSIONS.filters.all(all.length),
    flagged: SUBMISSIONS.filters.flagged(flagged),
    clean: SUBMISSIONS.filters.clean,
  };

  let content;
  if (students.isError) {
    content = (
      <div className="rounded-card border bg-card">
        <LoadError
          title={SUBMISSIONS.loadFailed}
          message={students.error.message}
          onRetry={() => void students.refetch()}
        />
      </div>
    );
  } else if (!students.data) {
    content = <Loading />;
  } else if (all.length === 0) {
    content = (
      <EmptyState
        icon={Users}
        title={SUBMISSIONS.empty.title}
        description={SUBMISSIONS.empty.body}
        className="rounded-card border bg-card py-14"
      />
    );
  } else {
    content = (
      <SubmissionsList
        students={shown}
        total={all.length}
        selected={selected}
        hasMenu={underWay}
        onOpen={goTo}
        onAllowRejoin={(student) => void letContinue(student)}
      />
    );
  }

  return (
    <PageContainer>
      <Header sessionId={sessionId} examTitle={session?.examTitle} />
      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as Filter)}
        className="flex flex-col gap-[22px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList aria-label={SUBMISSIONS.filters.label}>
            {FILTERS.map((id) => (
              <TabsTrigger key={id} value={id}>
                {labels[id]}
              </TabsTrigger>
            ))}
          </TabsList>
          <SearchField value={search} onChange={setSearch} />
        </div>
        {FILTERS.map((id) => (
          <TabsContent key={id} value={id} className="pt-0">
            {content}
          </TabsContent>
        ))}
      </Tabs>
      <StudentDetailsDialog
        sessionId={sessionId}
        participantId={selected}
        onClose={() => goTo(null)}
      />
    </PageContainer>
  );
}
