'use client';

import type { ImportJobView } from '@gradify/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { messageOf } from '@/features/auth/formErrors';
import { examQuery } from '@/features/exams/api';
import { useImportJob } from './api';
import { ImportDone } from './ImportDone';
import { ImportFailed } from './ImportFailed';
import { ImportStepper } from './ImportScreen';
import { IMPORT } from './messages';
import { ProcessingStep } from './ProcessingStep';
import { ReviewScreen } from './ReviewScreen';
import { useImportUpdates } from './useImportUpdates';

const isRunning = (job: ImportJobView | undefined) =>
  job?.status === 'uploaded' || job?.status === 'queued' || job?.status === 'processing';

/**
 * An import after the upload (DESIGN-NOTES 2.2 row 12): Processing, then Review, or a failure
 * (with the drafts found before it, when kept), then Done once they are in the exam.
 */
export function ImportJobScreen({ examId, jobId }: { examId: string; jobId: string }) {
  // Only for the breadcrumb, as on the Upload step.
  const { data: exam } = useQuery(examQuery(examId));
  const { data: job, error, refetch } = useImportJob(jobId);
  useImportUpdates(jobId, isRunning(job));
  // A failed import with drafts: its failure first, then the drafts on request.
  const [reviewFailed, setReviewFailed] = useState(false);
  const showsReview =
    job?.status === 'review' || (job?.status === 'failed' && job.canReview && reviewFailed);

  return (
    <PageContainer>
      <PageHeader
        title={IMPORT.title}
        eyebrow={exam ? IMPORT.eyebrow(exam.title) : IMPORT.section}
      />
      <ImportStepper current={showsReview || job?.status === 'done' ? 2 : 1} />
      {job ? (
        showsReview ? (
          <ReviewScreen job={job} />
        ) : job.status === 'done' ? (
          <ImportDone job={job} />
        ) : job.status === 'failed' ? (
          <ImportFailed job={job} onReview={() => setReviewFailed(true)} />
        ) : (
          <ProcessingStep job={job} />
        )
      ) : error ? (
        <LoadError
          title={IMPORT.loadFailed}
          message={messageOf(error)}
          onRetry={() => void refetch()}
        />
      ) : (
        <div role="status">
          <span className="sr-only">{IMPORT.loading}</span>
          <Skeleton className="h-64 rounded-card" />
        </div>
      )}
    </PageContainer>
  );
}
