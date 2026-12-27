'use client';

import type { StudentRow } from '@gradify/shared';
import { Ellipsis, Flag, MonitorSmartphone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LIVE } from '@/features/live/messages';
import { formatScore } from '@/features/results/format';
import { cn } from '@/lib/utils';
import { initialsOf } from './format';
import { SUBMISSIONS } from './messages';

/**
 * The list's columns, as in the mockup: Student, Score, Monitoring, View details; on phones
 * (the mockup's .mob rules) the last one goes. While the session runs a 44 px column holds the
 * row menu. Tailwind needs the whole class names.
 */
export const gridOf = (hasMenu: boolean) =>
  hasMenu
    ? 'grid-cols-[minmax(0,1.5fr)_0.8fr_1fr_44px] md:grid-cols-[minmax(0,2.4fr)_1fr_1.2fr_1fr_44px]'
    : 'grid-cols-[minmax(0,1.5fr)_0.8fr_1fr] md:grid-cols-[minmax(0,2.4fr)_1fr_1.2fr_1fr]';

/** Same padding as the header row. */
export const ROW = 'grid items-center gap-3 px-3.5 md:px-5';

function Monitoring({ student }: { student: StudentRow }) {
  if (student.flagCount > 0) {
    return (
      <Badge variant="amber">
        <Flag aria-hidden="true" />
        {SUBMISSIONS.flags(student.flagCount)}
      </Badge>
    );
  }
  if (student.noFullscreen) {
    // The column is narrower than this label on phones: it wraps.
    return (
      <Badge className="max-md:rounded-[10px] max-md:whitespace-normal">
        {SUBMISSIONS.noFullscreen}
      </Badge>
    );
  }
  return <span className="text-[13px] text-muted-foreground">{SUBMISSIONS.noFlags}</span>;
}

/** The "⋯" of a row (DESIGN-NOTES 4.7): Let them continue on another device. */
function RowMenu({ name, onAllowRejoin }: { name: string; onAllowRejoin: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={LIVE.roster.actionsFor(name)}
          // 44 px at every width; above the row's button, which covers the whole row.
          className="relative z-10 -my-[7px] size-11 text-muted-foreground md:size-11"
        >
          <Ellipsis aria-hidden="true" className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onAllowRejoin}>
          <MonitorSmartphone aria-hidden="true" />
          {LIVE.rejoin.action}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface SubmissionRowProps {
  student: StudentRow;
  /** Its details are open. */
  isSelected: boolean;
  onOpen: () => void;
  /** The session runs: the row has a menu column. */
  hasMenu: boolean;
  onAllowRejoin: () => void;
}

/**
 * One student: avatar, name, score, monitoring flags and "View details ›". A row can't be one
 * button with a menu inside, so the name's button stretches over the whole row and the menu sits
 * above it.
 */
export function SubmissionRow({
  student,
  isSelected,
  onOpen,
  hasMenu,
  onAllowRejoin,
}: SubmissionRowProps) {
  return (
    <div
      role="row"
      data-selected={isSelected}
      className={cn(
        ROW,
        gridOf(hasMenu),
        'relative border-t py-[11px] text-body font-medium transition-colors duration-150',
        isSelected ? 'bg-sky-soft' : 'hover:bg-surface',
      )}
    >
      <div role="cell" className="min-w-0">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={onOpen}
          className="flex w-full min-w-0 items-center gap-2.5 text-left outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid"
        >
          <span
            aria-hidden="true"
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-sky-soft text-[11px] font-bold text-sky-text"
          >
            {initialsOf(student.name)}
          </span>
          <span className="min-w-0 truncate font-semibold">{student.name}</span>
        </button>
      </div>
      <div role="cell" className="font-bold whitespace-nowrap tabular-nums">
        {formatScore(student.score, student.maxScore)}
      </div>
      <div role="cell" className="min-w-0">
        <Monitoring student={student} />
      </div>
      <div
        role="cell"
        className="text-right text-[13px] font-bold whitespace-nowrap text-sky-text max-md:hidden"
      >
        {SUBMISSIONS.viewDetails}
        <span aria-hidden="true"> ›</span>
      </div>
      {hasMenu && (
        <div role="cell" className="flex justify-end">
          {student.status !== 'submitted' && (
            <RowMenu name={student.name} onAllowRejoin={onAllowRejoin} />
          )}
        </div>
      )}
    </div>
  );
}
