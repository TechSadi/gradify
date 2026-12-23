import type { ImportJobView } from '@gradify/shared';
import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { builderPath } from '@/features/exams/examDisplay';
import { IMPORT } from './messages';

/** An import whose questions are in the exam (decided in step 4.5, not in the mockup). */
export function ImportDone({ job }: { job: ImportJobView }) {
  return (
    <section
      aria-label={IMPORT.steps[2]}
      className="flex flex-col items-start gap-4 rounded-card border bg-card p-5 md:p-7"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-text">
          <CircleCheck aria-hidden="true" className="size-5" />
        </span>
        <p className="min-w-0 pt-2 text-body font-semibold">{IMPORT.done.title}</p>
      </div>
      <Button asChild>
        <Link href={builderPath(job.examId)}>{IMPORT.done.open}</Link>
      </Button>
    </section>
  );
}
