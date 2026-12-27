'use client';

import type { RosterRow } from '@gradify/shared';
import { Ellipsis, Flag, MonitorSmartphone } from 'lucide-react';
import { useId, useState } from 'react';
import { Avatar } from '@/components/common/Avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { LIVE } from './messages';
import { RosterStatusPill } from './RosterStatusPill';

/** As in the mockup: "Showing 11 of 38 students · Show all". */
export const ROSTER_PREVIEW_ROWS = 11;

const { roster: copy } = LIVE;

/** DESIGN-NOTES 4.3: phones keep only name, status and monitoring. */
const DESKTOP_ONLY = 'max-md:hidden';

/** On phones the longer labels wrap, so the badge and the name both fit at 360 px. */
const PHONE_BADGE = 'max-md:gap-1.5 max-md:rounded-[10px] max-md:px-2 max-md:whitespace-normal';
const PHONE_LABEL = 'min-w-0 min-[380px]:max-md:min-w-[66px]';

/** "Aminata K." → "AK" */
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

function Progress({ row }: { row: RosterRow }) {
  const isStarted = row.status === 'answering' || row.status === 'submitted' || row.answered > 0;
  const percent = row.total > 0 ? Math.round((row.answered / row.total) * 100) : 0;
  return (
    <div className="flex items-center gap-2.5">
      <div aria-hidden="true" className="h-1.5 min-w-16 flex-1 rounded-full bg-track">
        <div
          className={cn('h-1.5 rounded-full', row.status === 'submitted' ? 'bg-success' : 'bg-sky')}
          style={{ width: `${isStarted ? percent : 0}%` }}
        />
      </div>
      <span className="w-10 text-meta text-muted-foreground tabular-nums">
        {isStarted ? `${row.answered}/${row.total}` : copy.noProgress}
      </span>
    </div>
  );
}

/** The latest flag; else, in grey, that the browser has no full screen, which is not a flag. */
function Monitoring({ row }: { row: RosterRow }) {
  if (row.flagCount > 0) {
    return (
      <Badge variant="warning" className={PHONE_BADGE}>
        <Flag aria-hidden="true" className="shrink-0" />
        <span className={PHONE_LABEL}>
          {row.lastFlag ? LIVE.flags[row.lastFlag.type] : LIVE.flagged}
        </span>
      </Badge>
    );
  }
  if (row.noFullscreen) {
    return (
      <Badge className={PHONE_BADGE}>
        <span className={PHONE_LABEL}>{LIVE.flags.fullscreen_unsupported}</span>
      </Badge>
    );
  }
  return <span className="text-[13px] font-semibold text-muted-foreground">{copy.noFlags}</span>;
}

/** The "⋯" of a row: Let them continue on another device. */
function RowMenu({ row, onAllowRejoin }: { row: RosterRow; onAllowRejoin: (id: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={copy.actionsFor(row.name)}
          // 44 px at every width: a tap target in a dense table.
          className="size-11 text-muted-foreground md:size-11"
        >
          <Ellipsis aria-hidden="true" className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onAllowRejoin(row.participantId)}>
          <MonitorSmartphone aria-hidden="true" />
          {LIVE.rejoin.action}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface RosterTableProps {
  /** "Joined so far" in the lobby. */
  title: string;
  /** In join order. */
  rows: RosterRow[];
  /** The session is over: nobody else can join, so an empty roster says so. */
  hasEnded?: boolean;
  /**
   * Students can be flagged: a note under the table says what flags are, and on phones the
   * avatars make room for the badges.
   */
  hasStarted?: boolean;
  /**
   * Adds the row menu (step 3.3) to every student who hasn't submitted. Left out once the
   * session has ended: there is nothing left to continue.
   */
  onAllowRejoin?: ((participantId: string) => void) | undefined;
}

/** The students of a live session: progress and flags only, never their answers. */
export function RosterTable({
  title,
  rows,
  hasEnded = false,
  hasStarted = false,
  onAllowRejoin,
}: RosterTableProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const shown = isExpanded ? rows : rows.slice(0, ROSTER_PREVIEW_ROWS);
  const hasMore = rows.length > ROSTER_PREVIEW_ROWS;

  return (
    <section className="px-4 pt-7 pb-10 md:px-8">
      <h2 id={titleId} className="mb-3.5 text-[15px] font-bold text-foreground-sub">
        {title}
      </h2>
      <div className="overflow-hidden rounded-card border bg-card">
        {rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-body text-foreground-sub">
            {hasEnded ? copy.emptyEnded : copy.empty}
          </p>
        ) : (
          <Table label={title} aria-labelledby={titleId}>
            <TableHeader>
              <TableRow>
                <TableHead className={cn('w-12', DESKTOP_ONLY)}>{copy.columns.number}</TableHead>
                <TableHead className="max-md:pr-1.5 max-md:pl-3.5">
                  {copy.columns.student}
                </TableHead>
                <TableHead className={DESKTOP_ONLY}>{copy.columns.joined}</TableHead>
                <TableHead className="px-1.5 md:px-3">{copy.columns.status}</TableHead>
                <TableHead className={cn('w-[22%]', DESKTOP_ONLY)}>
                  {copy.columns.progress}
                </TableHead>
                <TableHead className="px-1.5 last:pr-3 md:px-3 md:last:pr-[22px]">
                  {copy.columns.monitoring}
                </TableHead>
                {onAllowRejoin && (
                  <TableHead className="w-0 px-0 last:pr-1 md:last:pr-3">
                    <span className="sr-only">{copy.actions}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody id={bodyId}>
              {shown.map((row, index) => (
                <TableRow key={row.participantId}>
                  <TableCell
                    className={cn('py-[11px] text-muted-foreground tabular-nums', DESKTOP_ONLY)}
                  >
                    {index + 1}
                  </TableCell>
                  {/* max-w-0 + w-full: the name takes the space left and is cut, not wrapped. */}
                  <TableCell className="w-full max-w-0 py-[11px] max-md:pr-1.5 max-md:pl-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar
                        isDecorative
                        name={row.name}
                        initials={initialsOf(row.name)}
                        className={cn(
                          'size-[30px] bg-sky-soft text-[11px] text-sky-text',
                          hasStarted && 'max-md:hidden',
                        )}
                      />
                      <span className="min-w-0 truncate font-semibold">{row.name}</span>
                    </div>
                  </TableCell>
                  <TableCell
                    className={cn(
                      'py-[11px] whitespace-nowrap text-foreground-sub tabular-nums',
                      DESKTOP_ONLY,
                    )}
                  >
                    {row.submittedAt === null
                      ? formatTime(row.joinedAt)
                      : copy.submittedAt(formatTime(row.submittedAt))}
                  </TableCell>
                  <TableCell className="px-1.5 py-[11px] md:px-3">
                    <RosterStatusPill status={row.status} />
                  </TableCell>
                  <TableCell className={cn('py-[11px]', DESKTOP_ONLY)}>
                    <Progress row={row} />
                  </TableCell>
                  <TableCell className="px-1.5 py-[11px] last:pr-3 md:px-3 md:last:pr-[22px]">
                    <Monitoring row={row} />
                  </TableCell>
                  {onAllowRejoin && (
                    <TableCell className="w-0 px-0 py-0.5 last:pr-1 md:last:pr-3">
                      {row.status !== 'submitted' && (
                        <RowMenu row={row} onAllowRejoin={onAllowRejoin} />
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {hasMore && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t px-5 py-0.5 text-[13px] text-muted-foreground">
            <span>{copy.showing(shown.length, rows.length)}</span>
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={bodyId}
              onClick={() => setIsExpanded((value) => !value)}
              className="min-h-11 rounded-[8px] px-1 font-bold text-sky-text hover:underline"
            >
              {isExpanded ? copy.showFewer : copy.showAll}
            </button>
          </div>
        )}
      </div>
      {hasStarted && rows.length > 0 && (
        <p className="mt-3 text-meta text-muted-foreground">{LIVE.flagNote}</p>
      )}
    </section>
  );
}
