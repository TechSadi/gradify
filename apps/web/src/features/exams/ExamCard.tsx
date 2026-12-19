import type { ExamDTO } from '@gradify/shared';
import Link from 'next/link';
import { StatusPill } from '@/components/common/StatusPill';
import { formatCount } from '@/lib/format';
import { ExamCardMenu } from './ExamCardMenu';
import { actionOf, activityOf, builderPath, dateOf, modeOf } from './examDisplay';
import { EXAMS } from './messages';

interface ExamCardProps {
  exam: ExamDTO;
  now: Date;
  onDelete: (menuButton: HTMLElement | null) => void;
}

/** One exam on My exams (docs/design: StyleCExams). */
export function ExamCard({ exam, now, onDelete }: ExamCardProps) {
  const titleId = `exam-${exam.id}`;
  const action = actionOf(exam);
  return (
    <article
      aria-labelledby={titleId}
      className="flex h-full flex-col gap-3.5 rounded-card border bg-card px-5 py-[18px]"
    >
      <div className="flex items-center justify-between">
        <StatusPill status={exam.status} />
        <ExamCardMenu exam={exam} onDelete={onDelete} />
      </div>
      <div className="min-w-0">
        <h2 id={titleId} className="text-[16px] leading-normal font-bold tracking-[-0.01em]">
          <Link
            href={builderPath(exam.id)}
            className="-my-2.5 block py-2.5 hover:underline md:my-0 md:py-0"
          >
            {exam.title}
          </Link>
        </h2>
        <p className="mt-[3px] text-[13px] text-muted-foreground">
          {[exam.course, modeOf(exam)].filter(Boolean).join(' · ')}
        </p>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-foreground-sub">
        <span>{formatCount(exam.questionCount, 'question')}</span>
        <span>{EXAMS.minutes(exam.timeLimitSec)}</span>
        <span>{activityOf(exam, now)}</span>
      </p>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 border-t pt-3.5">
        <span className="text-meta text-muted-foreground">{dateOf(exam, now)}</span>
        <Link
          href={action.href}
          aria-describedby={titleId}
          className="-my-3 inline-flex min-h-11 items-center gap-1 text-[13px] font-bold text-sky-text hover:underline"
        >
          {action.label}
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </article>
  );
}
