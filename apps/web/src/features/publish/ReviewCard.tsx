import { Check, LoaderCircle, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { ChecklistRow } from '@/features/builder/checklist';
import { CHECKLIST } from '@/features/builder/messages';
import { cn } from '@/lib/utils';
import { PUBLISH } from './messages';

interface ReviewCardProps {
  /** "Calculus II, Midterm · 30 questions · 40 points" */
  summary: string;
  rows: readonly ChecklistRow[];
  canPublish: boolean;
  isPublishing: boolean;
  /** Why the last try failed. */
  alert?: ReactNode;
  onPublish: () => void;
}

export function ReviewCard({
  summary,
  rows,
  canPublish,
  isPublishing,
  alert,
  onPublish,
}: ReviewCardProps) {
  const { review } = PUBLISH;
  return (
    <section aria-labelledby="publish-review" className="rounded-card border bg-card p-5">
      <h2 id="publish-review" className="mb-1 text-card-title">
        {review.title}
      </h2>
      <p className="mb-3.5 text-[13px] wrap-anywhere text-muted-foreground">{summary}</p>
      <ul className="flex flex-col gap-2.5 text-body">
        {rows.map(({ ok, text }) => {
          const Icon = ok ? Check : TriangleAlert;
          return (
            <li key={text} className="flex gap-2.5">
              <Icon
                aria-hidden="true"
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  ok ? 'text-success-text' : 'text-amber-text',
                )}
              />
              <span className="min-w-0">
                <span className="sr-only">{ok ? CHECKLIST.passed : CHECKLIST.failed} </span>
                {text}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="my-3.5 text-meta text-muted-foreground">{review.locks}</p>
      {alert && <div className="mb-3.5">{alert}</div>}
      {/* Not a submit button: Enter in a field must not publish the exam. */}
      <Button
        type="button"
        size="lg"
        disabled={!canPublish || isPublishing}
        aria-busy={isPublishing}
        onClick={onPublish}
        className="w-full"
      >
        {isPublishing && <LoaderCircle aria-hidden="true" className="animate-spin" />}
        {review.publish}
      </Button>
    </section>
  );
}
