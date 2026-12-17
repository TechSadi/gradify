'use client';

import { type ExamDetailDTO, type PublishExamInput, validateExam } from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FormAlert } from '@/features/auth/FormAlert';
import { messageOf, setFieldErrors } from '@/features/auth/formErrors';
import { checklistRows } from '@/features/builder/checklist';
import { useLatestExam } from '@/features/exams/api';
import { builderPath } from '@/features/exams/examDisplay';
import { ApiError } from '@/lib/api';
import { formatCount } from '@/lib/format';
import { usePublishExam } from './api';
import { CurrentSessionNotice } from './CurrentSessionNotice';
import { PUBLISH } from './messages';
import { PublishedCard } from './PublishedCard';
import {
  PUBLISH_FIELDS,
  type PublishFormInput,
  publishFormOf,
  publishFormSchema,
  timingProblem,
} from './publishForm';
import { PublishSettings } from './PublishSettings';
import { ReviewCard } from './ReviewCard';

/** Settings and publish (DESIGN-NOTES 2.2 row 13). */
export function PublishScreen({ examId }: { examId: string }) {
  const { data, error, isFetchedAfterMount, refetch } = useLatestExam(examId);
  // A later fetch may fail: the teacher keeps the form they filled in.
  if (data && isFetchedAfterMount) {
    return <Publish exam={data} onOutdated={() => void refetch()} />;
  }
  return (
    <PageContainer>
      <PageHeader title={PUBLISH.title} eyebrow={PUBLISH.section} />
      {error ? (
        <div className="rounded-card border bg-card">
          <LoadError
            title={PUBLISH.loadFailed}
            message={messageOf(error)}
            onRetry={() => void refetch()}
          />
        </div>
      ) : (
        <div role="status" className="flex flex-col gap-[18px]">
          <span className="sr-only">{PUBLISH.loading}</span>
          {[1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-44 rounded-card" />
          ))}
        </div>
      )}
    </PageContainer>
  );
}

interface PublishProps {
  exam: ExamDetailDTO;
  /** The API knows a newer version of the exam. */
  onOutdated: () => void;
}

function Publish({ exam, onOutdated }: PublishProps) {
  const form = useForm<PublishFormInput, unknown, PublishExamInput>({
    resolver: zodResolver(publishFormSchema),
    defaultValues: publishFormOf(exam),
  });
  const values = useWatch({ control: form.control });
  const { mutate, data: result, isPending } = usePublishExam(exam.id);
  const [failure, setFailure] = useState<Error | null>(null);

  const { questions } = exam;
  const { ok, issues } = validateExam(exam);
  const problem = timingProblem(values);
  const rows = checklistRows(issues, {
    questionCount: questions.length,
    hasImported: questions.some(({ source }) => source === 'import'),
    timing: { ok: !problem, text: problem ?? PUBLISH.review.ready[values.mode ?? 'live'] },
  });
  const points = questions.reduce((sum, question) => sum + question.points, 0);
  const summary = [
    exam.title,
    formatCount(questions.length, 'question'),
    formatCount(points, 'point'),
  ].join(' · ');

  const publish = form.handleSubmit((input) => {
    setFailure(null);
    mutate(input, {
      onError: (error) => {
        if (!setFieldErrors(error, PUBLISH_FIELDS, form.setError)) setFailure(error);
        // Changed in another tab since it was loaded: show what is wrong with it now.
        if (error instanceof ApiError && error.code === 'EXAM_INVALID') onOutdated();
      },
    });
  });

  return (
    <PageContainer>
      <PageHeader title={PUBLISH.title} eyebrow={PUBLISH.eyebrow(exam.title)}>
        <Button asChild variant="secondary">
          <Link href={builderPath(exam.id)}>{PUBLISH.back}</Link>
        </Button>
      </PageHeader>
      {!result && <CurrentSessionNotice status={exam.status} session={exam.session} />}
      <form
        noValidate
        onSubmit={(event) => event.preventDefault()}
        className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        {/* Once published, what is on screen can't change any more. */}
        <fieldset disabled={result !== undefined} className="min-w-0">
          <legend className="sr-only">{PUBLISH.title}</legend>
          <PublishSettings form={form} />
        </fieldset>
        <div className="min-w-0 lg:sticky lg:top-5">
          {result ? (
            <PublishedCard result={result} />
          ) : (
            <ReviewCard
              summary={summary}
              rows={rows}
              canPublish={ok}
              isPublishing={isPending}
              alert={failure && <FormAlert>{messageOf(failure)}</FormAlert>}
              onPublish={() => void publish()}
            />
          )}
        </div>
      </form>
    </PageContainer>
  );
}
