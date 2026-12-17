'use client';

import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LoadError } from '@/components/common/LoadError';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { messageOf } from '@/features/auth/formErrors';
import { examQuery } from '@/features/exams/api';
import { Builder } from './Builder';
import { BUILDER } from './messages';

/** The exam builder (DESIGN-NOTES 2.2 row 11). */
export function BuilderScreen({ examId }: { examId: string }) {
  // Always the latest version to start from, then never again by itself: fetching while the
  // teacher types would put older text back.
  const { data, dataUpdatedAt, error, isFetchedAfterMount, refetch } = useQuery({
    ...examQuery(examId),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (data && !error && isFetchedAfterMount) {
    return (
      <Builder
        // A reload after a conflict starts over with what the API has.
        key={dataUpdatedAt}
        initialExam={data}
        onConflict={() => {
          toast.error(BUILDER.changedElsewhere);
          void refetch();
        }}
      />
    );
  }
  return (
    <>
      <FocusHeader title={BUILDER.page} />
      <main className="mx-auto w-full max-w-[1276px] px-4 py-8 md:px-7">
        {error ? (
          <LoadError
            title={BUILDER.loadFailed}
            message={messageOf(error)}
            onRetry={() => void refetch()}
          />
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}

function Loading() {
  return (
    <div role="status" className="flex flex-col gap-3.5">
      <span className="sr-only">{BUILDER.loading}</span>
      <Skeleton className="mb-2 h-9 w-2/3" />
      {[1, 2, 3].map((key) => (
        <Skeleton key={key} className="h-44 rounded-card" />
      ))}
    </div>
  );
}
