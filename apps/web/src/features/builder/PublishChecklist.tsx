import { cn } from '@/lib/utils';
import type { ChecklistRow } from './checklist';
import { CHECKLIST } from './messages';

interface PublishChecklistProps {
  rows: readonly ChecklistRow[];
  issueCount: number;
}

/** What still stops the exam from being published, as the teacher types. */
export function PublishChecklist({ rows, issueCount }: PublishChecklistProps) {
  return (
    <section aria-labelledby="checklist-title" className="rounded-card border bg-card p-5">
      <h2
        id="checklist-title"
        className="text-label tracking-[0.1em] text-muted-foreground uppercase"
      >
        {CHECKLIST.title}
      </h2>
      <p className="mt-1.5 mb-3 text-section">
        {issueCount === 0 ? CHECKLIST.ready : CHECKLIST.toFix(issueCount)}
      </p>
      <ul>
        {rows.map(({ ok, text }) => (
          <li key={text} className="flex items-start gap-2.5 border-t py-[9px] text-[13px]">
            <span
              aria-hidden="true"
              className={cn(
                'flex size-[18px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
                ok ? 'bg-success-soft text-success-text' : 'bg-warning-soft text-warning-text',
              )}
            >
              {ok ? '✓' : '!'}
            </span>
            <span className={cn('min-w-0', ok ? 'text-foreground-sub' : 'text-warning-text')}>
              <span className="sr-only">{ok ? CHECKLIST.passed : CHECKLIST.failed} </span>
              {text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
