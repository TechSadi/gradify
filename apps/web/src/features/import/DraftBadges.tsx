import type { ImportDraftFlag } from '@gradify/shared';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IMPORT } from './messages';

const { card: copy } = IMPORT.review;
const PILL =
  'inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[12px] font-semibold';

type ShownFlag = Exclude<ImportDraftFlag, 'no_answer'>;

/**
 * The flags worth a pill. A missing answer has none: the builder's warning ("Choose the correct
 * answer.", "Add at least one accepted answer.") says it, and goes once the answer is set.
 */
export function shownFlags(flags: readonly ImportDraftFlag[]): ShownFlag[] {
  return flags.filter((flag): flag is ShownFlag => flag !== 'no_answer');
}

/** Colour and an icon with the words, never colour alone (DESIGN-NOTES 4.1, rule 7). */
export function DraftBadges({ flags }: { flags: readonly ImportDraftFlag[] }) {
  const shown = shownFlags(flags);
  if (shown.length === 0) return null;
  return (
    <ul aria-label={copy.flagsLabel} className="flex flex-wrap items-center justify-end gap-1.5">
      {shown.map((flag) => (
        <li key={flag} className={cn(PILL, 'bg-warning-soft text-warning-text')}>
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{copy.flags[flag]}</span>
        </li>
      ))}
    </ul>
  );
}
