'use client';

import { formatJoinCode, type ParticipantDetails } from '@gradify/shared';
import { Flag, SearchX } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useParticipantDetails } from './api';
import { formatFlagWhen, formatLongDuration, howItEnded, initialsOf } from './format';
import { SUBMISSIONS } from './messages';

const { details: COPY, none: NONE } = SUBMISSIONS;

/** Another session's student, or an id that can't be one. */
const isNotFound = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.code === 'VALIDATION_ERROR');

const timeOf = (iso: string | null) => (iso === null ? NONE : formatTime(Date.parse(iso)));

function Loading() {
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">{COPY.loading}</span>
      <div className="flex items-center gap-3 pr-10">
        <Skeleton className="size-12 rounded-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
      <Skeleton className="h-[76px] rounded-option" />
      <Skeleton className="h-[200px] rounded-option" />
    </div>
  );
}

function Row({
  label,
  value,
  isFirst = false,
}: {
  label: string;
  value: string;
  isFirst?: boolean;
}) {
  return (
    <div className={cn('flex justify-between gap-4 py-2.5 text-body', !isFirst && 'border-t')}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Flags({ student }: { student: ParticipantDetails }) {
  const { flags } = student;
  const hasFlags = flags.length > 0;
  return (
    <section className="border-t pt-3.5">
      <h3
        className={cn(
          'flex items-center gap-2 text-body font-bold',
          hasFlags ? 'text-amber-text' : 'text-foreground',
        )}
      >
        <Flag aria-hidden="true" className="size-4" />
        {COPY.flagsTitle(flags.length)}
      </h3>
      {hasFlags ? (
        <>
          <ul className="mt-3 flex flex-col gap-2">
            {flags.map((flag) => (
              <li
                key={`${flag.type}-${flag.at}`}
                className="flex justify-between gap-2.5 rounded-[10px] bg-amber-soft px-3 py-2.5 text-[13px]"
              >
                <span className="font-semibold text-amber-text">
                  {SUBMISSIONS.flagTypes[flag.type]}
                </span>
                <span className="whitespace-nowrap text-foreground-sub tabular-nums">
                  {formatFlagWhen(flag.at, flag.durationMs)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2.5 text-meta leading-normal text-muted-foreground">{COPY.flagNote}</p>
        </>
      ) : (
        <p className="mt-2.5 text-[13px] text-success-text">{COPY.clean}</p>
      )}
    </section>
  );
}

function Details({ student }: { student: ParticipantDetails }) {
  const hasScore = student.score !== null;
  return (
    <>
      <div className="flex min-w-0 items-center gap-3 pr-10">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-sky-soft font-extrabold text-sky-text"
        >
          {initialsOf(student.name)}
        </span>
        <div className="min-w-0">
          <p className="text-[17px] leading-snug font-bold break-words">{student.name}</p>
          <p className="text-[13px] text-muted-foreground">
            {COPY.joined(formatJoinCode(student.joinCode))}
          </p>
        </div>
      </div>
      {/* Muted text on surface is only 4.3:1, so the label uses foreground-sub (DESIGN-NOTES 6). */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 rounded-option bg-surface p-4">
        <span className="text-[13px] font-semibold text-foreground-sub">{COPY.marks}</span>
        <span className="text-[30px] leading-tight font-extrabold tracking-[-0.02em] tabular-nums">
          {student.score !== null ? COPY.score(student.score, student.maxScore) : NONE}
          {hasScore && student.percent !== null && (
            <span className="text-[15px] font-extrabold text-foreground-sub">
              {COPY.percent(student.percent)}
            </span>
          )}
        </span>
      </div>
      <dl>
        <Row isFirst label={COPY.started} value={timeOf(student.startedAt)} />
        <Row label={COPY.submitted} value={timeOf(student.submittedAt)} />
        <Row
          label={COPY.timeTaken}
          value={student.durationSec === null ? NONE : formatLongDuration(student.durationSec)}
        />
        <Row
          label={COPY.howItEnded}
          value={student.status === 'submitted' ? howItEnded(student.submitReason) : NONE}
        />
        <Row
          label={COPY.rank}
          value={student.rank === null ? NONE : COPY.rankOf(student.rank, student.rankedCount)}
        />
      </dl>
      <Flags student={student} />
    </>
  );
}

function Body({ sessionId, participantId }: { sessionId: string; participantId: string }) {
  const query = useParticipantDetails(sessionId, participantId);
  if (query.data) return <Details student={query.data} />;
  if (query.isError && isNotFound(query.error)) {
    return (
      <EmptyState
        icon={SearchX}
        title={COPY.notFound.title}
        description={COPY.notFound.body}
        className="py-6"
      />
    );
  }
  if (query.isError) {
    return (
      <LoadError
        title={COPY.loadFailed}
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return <Loading />;
}

interface StudentDetailsDialogProps {
  sessionId: string;
  /** The student in the address (?student=), or null when closed. */
  participantId: string | null;
  onClose: () => void;
}

/**
 * The "Student details" pop-up card (DESIGN-NOTES 4.8): marks, times, how it ended, rank and
 * monitoring flags. Fetches its own data, so it opens straight from the address. Never the
 * student's answers.
 */
export function StudentDetailsDialog({
  sessionId,
  participantId,
  onClose,
}: StudentDetailsDialogProps) {
  // Keeps the last student while the card fades out, so it doesn't go blank as it closes.
  const [shown, setShown] = useState(participantId);
  if (participantId !== null && participantId !== shown) setShown(participantId);

  return (
    <Dialog open={participantId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className="max-w-[440px] gap-4 rounded-card p-[22px]"
        closeClassName="top-3.5 right-3.5 rounded-full border bg-card md:size-[34px]"
      >
        <DialogTitle className="sr-only">{COPY.title}</DialogTitle>
        {shown !== null && <Body sessionId={sessionId} participantId={shown} />}
      </DialogContent>
    </Dialog>
  );
}
