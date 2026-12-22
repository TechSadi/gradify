'use client';

import { useQuery } from '@tanstack/react-query';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { examQuery } from '@/features/exams/api';
import { cn } from '@/lib/utils';
import { IMPORT } from './messages';
import { UploadStep } from './UploadStep';

/** Import PDF / Word, step 1 (DESIGN-NOTES 2.2 row 12). The job page shows the other two. */
export function ImportScreen({ examId }: { examId: string }) {
  // Only for the breadcrumb: the upload works without it, and the API checks the exam.
  const { data: exam } = useQuery(examQuery(examId));
  return (
    <PageContainer>
      <PageHeader
        title={IMPORT.title}
        eyebrow={exam ? IMPORT.eyebrow(exam.title) : IMPORT.section}
      />
      <ImportStepper current={0} />
      <UploadStep examId={examId} />
    </PageContainer>
  );
}

/** Upload → Processing → Review questions. Steps already done show a tick. */
export function ImportStepper({ current }: { current: number }) {
  return (
    <ol aria-label={IMPORT.stepsLabel} className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      {IMPORT.steps.map((label, index) => {
        const reached = index <= current;
        return (
          <li
            key={label}
            aria-current={index === current ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2.5 text-body font-semibold',
              reached ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            <span
              className={cn(
                'inline-flex size-[26px] shrink-0 items-center justify-center rounded-full text-[12px] font-bold',
                // The mockup's white on sky is only 2.7:1; primary keeps 4.5:1 in both themes.
                reached ? 'bg-primary text-primary-foreground' : 'bg-track text-muted-foreground',
              )}
            >
              {index < current ? '✓' : index + 1}
            </span>
            {label}
            {index < IMPORT.steps.length - 1 && (
              <span aria-hidden="true" className="ml-1 h-0.5 w-6 bg-border md:w-10" />
            )}
          </li>
        );
      })}
    </ol>
  );
}
