'use client';

import { useId } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDay, formatTime } from '@/lib/format';
import { useSessionTrends } from './api';
import { formatPercent } from './format';
import { RESULTS } from './messages';

const { trends: COPY } = RESULTS;

/**
 * Across sessions, on the Overview tab: the average and median of each session of the same exam,
 * newest first, this one marked. Hidden for an exam run once, and if it can't be loaded: the
 * rest of the page doesn't need it.
 */
export function SessionTrends({ sessionId }: { sessionId: string }) {
  const titleId = useId();
  const { data } = useSessionTrends(sessionId);
  if (!data || data.sessions.length < 2) return null;
  const now = new Date();

  return (
    <section aria-labelledby={titleId} className="overflow-hidden rounded-card border bg-card">
      <div className="px-5 pt-5 pb-3">
        <h2 id={titleId} className="mb-1 text-[15px] font-bold">
          {COPY.title}
        </h2>
        <p className="text-[13px] text-muted-foreground">{COPY.sub}</p>
      </div>
      <Table label={COPY.tableLabel} className="min-w-[560px]">
        <TableHeader>
          <TableRow>
            <TableHead>{COPY.columns.session}</TableHead>
            <TableHead>{COPY.columns.version}</TableHead>
            <TableHead>{COPY.columns.submitted}</TableHead>
            <TableHead>{COPY.columns.average}</TableHead>
            <TableHead>{COPY.columns.median}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.sessions.map((session) => (
            <TableRow key={session.sessionId} aria-current={session.current ? 'true' : undefined}>
              <TableCell className="whitespace-nowrap">
                <span className="font-semibold">
                  {formatDay(session.date, now)}, {formatTime(Date.parse(session.date))}
                </span>
                {session.current && (
                  <Badge variant="sky" className="ml-2">
                    {COPY.current}
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-foreground-sub tabular-nums">
                {session.versionNo}
              </TableCell>
              <TableCell className="text-foreground-sub tabular-nums">
                {session.submitted}
              </TableCell>
              <TableCell className="font-bold tabular-nums">
                {formatPercent(session.average)}
              </TableCell>
              <TableCell className="font-bold tabular-nums">
                {formatPercent(session.median)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
