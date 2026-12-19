import { CheckCircle2, Loader2, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STUDENT_EXAM } from './messages';

export type SaveState = 'saved' | 'saving' | 'offline';

/** Saved / Saving… / Offline in the exam header, announced politely (DESIGN-NOTES 11). */
export function SaveStatus({ state }: { state: SaveState }) {
  return (
    <p
      role="status"
      className={cn(
        'flex shrink-0 items-center gap-1.5 text-meta whitespace-nowrap',
        state === 'offline' ? 'font-semibold text-warning-text' : 'text-muted-foreground',
      )}
    >
      {state === 'saved' && (
        <>
          <CheckCircle2 aria-hidden="true" className="size-3.5" />
          {STUDENT_EXAM.save.saved}
        </>
      )}
      {state === 'saving' && (
        <>
          <Loader2
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
          {STUDENT_EXAM.save.saving}
        </>
      )}
      {state === 'offline' && (
        <>
          <WifiOff aria-hidden="true" className="size-3.5" />
          <span aria-hidden="true" className="sm:hidden">
            {STUDENT_EXAM.save.offlineShort}
          </span>
          <span className="max-sm:sr-only">{STUDENT_EXAM.save.offline}</span>
        </>
      )}
    </p>
  );
}
