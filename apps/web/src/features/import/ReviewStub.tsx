import type { ImportJobView } from '@gradify/shared';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { IMPORT } from './messages';

/**
 * Step 3 of an import, for now only its banner (DESIGN-NOTES 2.2 row 12). The draft cards and
 * the original page come with the review step. With nothing to check the banner is green
 * (decided in step 4.4).
 */
export function ReviewStub({ job }: { job: ImportJobView }) {
  const attention = job.needsAttention > 0;
  const Icon = attention ? TriangleAlert : CircleCheck;
  return (
    <section aria-label={IMPORT.steps[2]} className="flex flex-col gap-[18px]">
      {/* Read out when a running import ends here. */}
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-card px-4 py-3.5 text-body font-semibold md:px-[18px]',
          attention ? 'bg-warning-soft text-warning-text' : 'bg-success-soft text-success-text',
        )}
      >
        <Icon aria-hidden="true" className="mt-px size-[18px] shrink-0" strokeWidth={1.8} />
        <p className="min-w-0">{IMPORT.review.found(job.draftCount, job.needsAttention)}</p>
      </div>
      <Card>
        <NotBuiltYet />
      </Card>
    </section>
  );
}
