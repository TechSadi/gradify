'use client';

import { type ExamDetailDTO, toStudentQuestion } from '@gradify/shared';
import { Eye, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { messageOf } from '@/features/auth/formErrors';
import type { Answers } from '@/features/exam/answers';
import { ExamView } from '@/features/exam/ExamView';
import { StaticTimerPill } from '@/features/exam/TimerPill';
import { useLatestExam } from '@/features/exams/api';
import { builderPath } from '@/features/exams/examDisplay';
import { PREVIEW } from './messages';

/** The draft as students will see it. The teacher can try it; nothing leaves the page. */
export function PreviewScreen({ examId }: { examId: string }) {
  const { data, error, isFetchedAfterMount, refetch } = useLatestExam(examId);

  if (data && !error && isFetchedAfterMount && data.questions.length > 0) {
    return <Preview exam={data} />;
  }
  return (
    <>
      <FocusHeader title={PREVIEW.page} />
      <main className="mx-auto w-full max-w-[820px] px-4 py-8 md:px-6">
        {error ? (
          <LoadError
            title={PREVIEW.loadFailed}
            message={messageOf(error)}
            onRetry={() => void refetch()}
          />
        ) : data && isFetchedAfterMount ? (
          <EmptyState
            icon={ListChecks}
            title={PREVIEW.empty.title}
            description={PREVIEW.empty.description}
          >
            <Button asChild>
              <Link href={builderPath(examId)}>{PREVIEW.back}</Link>
            </Button>
          </EmptyState>
        ) : (
          <div role="status" className="flex flex-col gap-3.5">
            <span className="sr-only">{PREVIEW.loading}</span>
            <Skeleton className="mb-4 h-9 w-2/3" />
            {[1, 2, 3, 4].map((key) => (
              <Skeleton key={key} className="h-[62px] rounded-option" />
            ))}
          </div>
        )}
      </main>
    </>
  );
}

function Preview({ exam }: { exam: ExamDetailDTO }) {
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [flagged, setFlagged] = useState<ReadonlySet<string>>(new Set());
  // In the teacher's order: every student gets their own.
  const questions = useMemo(
    () => exam.questions.map((question, index) => toStudentQuestion(question, index + 1)),
    [exam.questions],
  );

  return (
    <ExamView
      title={exam.title}
      questions={questions}
      current={current}
      answers={answers}
      flagged={flagged}
      isMonitored={exam.delivery.monitoring !== 'off'}
      timer={<StaticTimerPill seconds={exam.timeLimitSec} />}
      ribbon={<Ribbon examId={exam.id} />}
      onNavigate={setCurrent}
      onAnswer={(id, response) => setAnswers((all) => ({ ...all, [id]: response }))}
      onFlag={(id, isFlagged) =>
        setFlagged((all) => new Set(isFlagged ? [...all, id] : [...all].filter((x) => x !== id)))
      }
      onReview={() => toast(PREVIEW.submit)}
    />
  );
}

function Ribbon({ examId }: { examId: string }) {
  return (
    <aside
      aria-label={PREVIEW.page}
      className="flex flex-wrap items-center justify-between gap-x-4 bg-amber-soft px-4 py-1 text-[13px] text-amber-text md:px-8"
    >
      <p className="flex flex-wrap items-center gap-x-2">
        <Eye aria-hidden="true" className="size-4" />
        <strong className="font-bold">{PREVIEW.ribbon}</strong>
        {PREVIEW.note}
      </p>
      <Link
        href={builderPath(examId)}
        className="flex min-h-11 items-center font-semibold underline md:min-h-8"
      >
        {PREVIEW.back}
      </Link>
    </aside>
  );
}
