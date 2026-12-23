'use client';

import { ERROR_MESSAGES, type ImportJobView } from '@gradify/shared';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { importPath } from '@/features/exams/examDisplay';
import { useRetryImport } from './api';
import { IMPORT } from './messages';
import { FileTile } from './ProcessingStep';

/**
 * A failed import (decided in step 4.4, not in the mockup): the file, why it failed, **Retry**
 * while the job allows its one retry, and **Upload another file**. The upload is kept. When the
 * questions found before it stopped were kept (step 4.5), **Review what was found** comes first.
 */
export function ImportFailed({ job, onReview }: { job: ImportJobView; onReview: () => void }) {
  const hasDrafts = job.canReview && job.draftCount > 0;
  const retry = useRetryImport(job.id);
  const message = retry.isError
    ? messageOf(retry.error)
    : ERROR_MESSAGES[job.errorCode ?? 'IMPORT_FAILED'];

  return (
    <section
      aria-label={IMPORT.steps[1]}
      className="flex flex-col gap-[18px] rounded-card border bg-card p-4 md:p-7"
    >
      <FileTile job={job} />
      <div
        role="alert"
        className="flex gap-2.5 rounded-input bg-danger-soft px-3.5 py-3 text-body leading-normal text-danger-text"
      >
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p className="min-w-0">{message}</p>
      </div>
      {hasDrafts && (
        <p className="text-body font-semibold">{IMPORT.failed.partial(job.draftCount)}</p>
      )}
      <div className="flex flex-wrap gap-2.5">
        {hasDrafts && (
          <Button type="button" onClick={onReview}>
            {IMPORT.failed.review}
          </Button>
        )}
        {job.canRetry && !retry.isError && (
          <Button
            type="button"
            variant={hasDrafts ? 'secondary' : 'primary'}
            disabled={retry.isPending}
            onClick={() => retry.mutate()}
          >
            {retry.isPending && (
              <LoaderCircle
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            {IMPORT.failed.retry}
          </Button>
        )}
        <Button
          asChild
          variant={hasDrafts || (job.canRetry && !retry.isError) ? 'secondary' : 'primary'}
        >
          <Link href={importPath(job.examId)}>{IMPORT.failed.another}</Link>
        </Button>
      </div>
    </section>
  );
}
