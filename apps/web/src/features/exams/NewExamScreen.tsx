'use client';

import type { ExamDTO } from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormAlert } from '@/features/auth/FormAlert';
import { messageOf, setFieldErrors } from '@/features/auth/formErrors';
import { Field, fieldAria, TextField } from '@/features/auth/TextField';
import { examQuery, useCreateExam, useDuplicateExam, useExams } from './api';
import { builderPath } from './examDisplay';
import { NEW_EXAM } from './messages';
import {
  changesOf,
  EMPTY_FORM,
  FIELDS,
  formOfCopy,
  type NewExamInput,
  newExamFormSchema,
  type NewExamValues,
} from './newExamForm';
import { type Start, StartPicker } from './StartPicker';

const CARD = 'rounded-card border bg-card p-5 md:p-6';

/** Create a new exam (DESIGN-NOTES 2.2 row 10): how to start, then its details. */
export function NewExamScreen() {
  const router = useRouter();
  const client = useQueryClient();
  const exams = useExams();
  const create = useCreateExam();
  const duplicate = useDuplicateExam();
  const [start, setStart] = useState<Start>('blank');
  const [source, setSource] = useState('');
  const [sourceError, setSourceError] = useState<string>();
  const [loadingSource, setLoadingSource] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  /** Created: the button stays off while the builder opens, so a second click can't repeat it. */
  const [opening, setOpening] = useState(false);
  /** The choice being loaded, so a slower, older answer is ignored. */
  const wanted = useRef('');
  const sourceRef = useRef<HTMLSelectElement>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<NewExamInput, unknown, NewExamValues>({
    resolver: zodResolver(newExamFormSchema),
    defaultValues: EMPTY_FORM,
  });

  /** Fills the details from the exam to copy, or empties them. */
  const chooseSource = async (id: string) => {
    wanted.current = id;
    setSource(id);
    setSourceError(undefined);
    setFailure(null);
    if (!id) {
      setLoadingSource(false);
      return reset(EMPTY_FORM);
    }
    setLoadingSource(true);
    try {
      const exam = await client.fetchQuery(examQuery(id));
      if (wanted.current === id) reset(formOfCopy(exam));
    } catch (error) {
      if (wanted.current !== id) return;
      setSource('');
      setSourceError(messageOf(error));
    } finally {
      if (wanted.current === id) setLoadingSource(false);
    }
  };

  const chooseStart = (next: Start) => {
    setStart(next);
    // Details typed by hand stay; those of a copied exam go.
    if (next === 'blank' && source) void chooseSource('');
    setSourceError(undefined);
  };

  const onSubmit = async (values: NewExamValues) => {
    setFailure(null);
    try {
      const exam =
        start === 'duplicate'
          ? await duplicate.mutateAsync({ id: source, changes: changesOf(values, dirtyFields) })
          : await create.mutateAsync(values);
      setOpening(true);
      router.push(builderPath(exam.id));
    } catch (error) {
      if (!setFieldErrors(error, FIELDS, setError)) setFailure(error);
    }
  };

  const busy = isSubmitting || opening || loadingSource;
  const needsSource = start === 'duplicate' && !source;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (needsSource) {
      setSourceError(NEW_EXAM.source.required);
      sourceRef.current?.focus();
      return;
    }
    void handleSubmit(onSubmit)(event);
  };

  const { details } = NEW_EXAM;
  return (
    <PageContainer width="narrow">
      <PageHeader title={NEW_EXAM.title} eyebrow={NEW_EXAM.eyebrow} />
      <form noValidate onSubmit={submit} className="flex flex-col gap-[22px]">
        <section aria-labelledby="new-exam-start" className={CARD}>
          <h2 id="new-exam-start" className="text-card-title">
            {NEW_EXAM.start.title}
          </h2>
          <p className="mt-1 mb-[18px] text-body text-foreground-sub">{NEW_EXAM.start.hint}</p>
          <StartPicker
            value={start}
            onChange={chooseStart}
            // Until the list arrives, assume there is one. The picker shows a failure.
            canDuplicate={exams.data?.length !== 0}
            labelledBy="new-exam-start"
          />
          {start === 'duplicate' && (
            <div className="mt-[18px]">
              <SourceField
                ref={sourceRef}
                exams={exams.data ?? []}
                value={source}
                error={sourceError ?? (exams.isError ? messageOf(exams.error) : undefined)}
                onChange={(id) => void chooseSource(id)}
              />
            </div>
          )}
        </section>

        <section aria-labelledby="new-exam-details" aria-busy={loadingSource} className={CARD}>
          <h2 id="new-exam-details" className="mb-[18px] text-card-title">
            {details.title}
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <TextField
                id="ne-title"
                label={details.examTitle}
                autoComplete="off"
                error={errors.title?.message}
                {...register('title')}
              />
            </div>
            <TextField
              id="ne-course"
              label={details.course}
              autoComplete="off"
              error={errors.course?.message}
              {...register('course')}
            />
            <Field id="ne-time" label={details.timeLimit} error={errors.timeLimitSec?.message}>
              <div className="relative">
                <Input
                  id="ne-time"
                  inputMode="numeric"
                  autoComplete="off"
                  className="pr-20"
                  {...fieldAria('ne-time', errors.timeLimitSec?.message, 'ne-time-unit')}
                  {...register('timeLimitSec')}
                />
                <span
                  id="ne-time-unit"
                  className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-body text-muted-foreground"
                >
                  {details.minutes}
                </span>
              </div>
            </Field>
            <div className="md:col-span-2">
              <Field
                id="ne-instructions"
                label={details.instructions}
                labelHint={details.optional}
                error={errors.instructions?.message}
              >
                <Textarea
                  id="ne-instructions"
                  rows={3}
                  {...fieldAria('ne-instructions', errors.instructions?.message)}
                  {...register('instructions')}
                />
              </Field>
            </div>
          </div>
        </section>

        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <div className="flex flex-wrap justify-end gap-2.5">
          <Button asChild variant="secondary" size="lg">
            <Link href="/exams">{NEW_EXAM.cancel}</Link>
          </Button>
          <Button type="submit" size="lg" disabled={busy} aria-busy={busy}>
            {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {NEW_EXAM.create}
            <span aria-hidden="true">→</span>
          </Button>
        </div>
      </form>
    </PageContainer>
  );
}

interface SourceFieldProps {
  ref: React.Ref<HTMLSelectElement>;
  exams: ExamDTO[];
  value: string;
  error: string | undefined;
  onChange: (id: string) => void;
}

/** The exam to copy. A native select: it stays usable with many exams and on phones. */
function SourceField({ ref, exams, value, error, onChange }: SourceFieldProps) {
  return (
    <Field id="ne-source" label={NEW_EXAM.source.label} error={error}>
      <select
        ref={ref}
        id="ne-source"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-[46px] w-full min-w-0 rounded-input border-[1.5px] border-input-border bg-input px-3 text-[15px] font-medium text-ellipsis text-foreground aria-invalid:border-danger"
        {...fieldAria('ne-source', error)}
      >
        <option value="">{NEW_EXAM.source.placeholder}</option>
        {exams.map(({ id, title, course }) => (
          <option key={id} value={id}>
            {course ? `${title} · ${course}` : title}
          </option>
        ))}
      </select>
    </Field>
  );
}
