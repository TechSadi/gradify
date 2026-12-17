import { cn } from '@/lib/utils';
import { BUILDER } from './messages';
import type { SaveState } from './saveQueue';

/** "Draft · saved" next to the breadcrumb. */
export function SaveStatus({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span
        role="status"
        className={cn(
          'rounded-full px-[9px] py-[3px] text-meta whitespace-nowrap',
          state === 'failed' ? 'bg-danger-soft text-danger-text' : 'bg-surface text-foreground-sub',
        )}
      >
        {BUILDER.save[state]}
      </span>
      {state === 'failed' && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 text-meta font-semibold text-sky-text underline md:min-h-9"
        >
          {BUILDER.save.retry}
        </button>
      )}
    </div>
  );
}
