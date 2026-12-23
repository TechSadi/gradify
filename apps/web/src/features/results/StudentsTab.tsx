'use client';

import type { SessionStudents } from '@gradify/shared';
import { Users } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSessionStudents } from './api';
import { formatDuration, formatScore } from './format';
import { RESULTS } from './messages';

const { students: COPY } = RESULTS;

type Student = SessionStudents['students'][number];

/** How the attempt ended, or where the student is if they haven't submitted. */
function endingOf(student: Student): string {
  if (student.status === 'submitted') {
    return student.submitReason ? COPY.reasons[student.submitReason] : RESULTS.none;
  }
  return COPY.statuses[student.status];
}

/**
 * The Students tab (tpl-Results): one row per student, by rank, with their score and time.
 * Never their answers (SPEC, product decisions).
 */
export function StudentsTab({ sessionId }: { sessionId: string }) {
  const query = useSessionStudents(sessionId);

  if (query.isError) {
    return (
      <LoadError
        title={COPY.loadFailed}
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (!query.data) {
    return (
      <div role="status">
        <span className="sr-only">{RESULTS.loading}</span>
        <Skeleton className="h-[320px] rounded-card" />
      </div>
    );
  }
  const { students } = query.data;
  if (students.length === 0) {
    return (
      <EmptyState
        icon={Users}
        title={COPY.empty.title}
        description={COPY.empty.body}
        className="rounded-card border bg-card py-14"
      />
    );
  }

  return (
    <section className="overflow-hidden rounded-card border bg-card">
      <Table label={COPY.label} className="min-w-[760px]">
        <TableHeader>
          <TableRow>
            <TableHead className="w-16">{COPY.columns.rank}</TableHead>
            <TableHead>{COPY.columns.student}</TableHead>
            <TableHead>{COPY.columns.score}</TableHead>
            <TableHead>{COPY.columns.time}</TableHead>
            <TableHead>{COPY.columns.submitted}</TableHead>
            <TableHead>{COPY.columns.proctoring}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {students.map((student) => (
            <TableRow key={student.participantId}>
              <TableCell className="font-semibold text-foreground-sub tabular-nums">
                {student.rank ?? RESULTS.none}
              </TableCell>
              <TableCell className="max-w-[280px] font-semibold break-words">
                {student.name}
              </TableCell>
              <TableCell className="font-bold whitespace-nowrap tabular-nums">
                {formatScore(student.score, student.maxScore)}
              </TableCell>
              <TableCell className="text-foreground-sub tabular-nums">
                {formatDuration(student.durationSec)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-foreground-sub">
                {endingOf(student)}
              </TableCell>
              <TableCell>
                {student.violationCount === 0 ? (
                  <Badge variant="neutral">{COPY.noEvents}</Badge>
                ) : (
                  <Badge variant="warning">{COPY.events(student.violationCount)}</Badge>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
