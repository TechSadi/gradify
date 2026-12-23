'use client';

import { type ExamDetailDTO, type QuestionType, validateExam } from '@gradify/shared';
import { FileUp, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type MouseEvent, useCallback, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { FocusHeader } from '@/components/layout/FocusHeader';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { importPath } from '@/features/exams/examDisplay';
import { AddQuestionMenu } from './AddQuestionMenu';
import { checklistRows } from './checklist';
import { DeliveryCard } from './DeliveryCard';
import { ExamDetailsDialog } from './ExamDetailsDialog';
import { BUILDER, QUESTION } from './messages';
import { PublishChecklist } from './PublishChecklist';
import { QuestionList } from './QuestionList';
import { SaveConflict } from './saveQueue';
import { SaveStatus } from './SaveStatus';
import { useBuilder } from './useBuilder';

interface BuilderProps {
  /** As loaded. From then on the builder keeps its own copy. */
  initialExam: ExamDetailDTO;
  onConflict: () => void;
}

/** A conflict has its own message. */
const showError = (error: unknown) => {
  if (!(error instanceof SaveConflict)) toast.error(messageOf(error));
};

export function Builder({ initialExam, onConflict }: BuilderProps) {
  const router = useRouter();
  const { store, exam, save } = useBuilder(initialExam, onConflict);
  const { questions } = exam;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const { issues } = useMemo(() => validateExam(exam), [exam]);
  const rows = checklistRows(issues, {
    questionCount: questions.length,
    hasImported: questions.some(({ source }) => source === 'import'),
  });

  /** The new question opens for editing. */
  const addQuestion = async (type: QuestionType) => {
    setIsAdding(true);
    try {
      setEditingId(await store.addQuestion(type));
    } catch (error) {
      showError(error);
    } finally {
      setIsAdding(false);
    }
  };

  const toggle = useCallback(
    (id: string) => setEditingId((current) => (current === id ? null : id)),
    [],
  );
  const duplicate = useCallback(
    (id: string) => void store.duplicateQuestion(id).then(setEditingId, showError),
    [store],
  );

  /** The next page loads the exam from the API, so every edit must be there first. */
  const leave = async (event: MouseEvent<HTMLAnchorElement>) => {
    // Opens a new tab: this page stays, and hiding it saves.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const href = event.currentTarget.pathname;
    try {
      await store.saveAll();
      router.push(href);
    } catch (error) {
      showError(error);
    }
  };

  const deletingNumber = questions.findIndex(({ id }) => id === deletingId) + 1;
  const isDeleted = useRef(false);
  const confirmDelete = async () => {
    if (!deletingId) return;
    try {
      await store.deleteQuestion(deletingId);
      isDeleted.current = true;
    } catch (error) {
      showError(error);
    }
    setDeletingId(null);
  };

  const points = questions.reduce((sum, question) => sum + (question.points || 0), 0);

  return (
    <>
      <FocusHeader
        title={exam.title}
        parent={{ label: BUILDER.section, href: '/exams' }}
        status={<SaveStatus state={save} onRetry={() => void store.flush()} />}
      >
        <ExamDetailsDialog
          trigger={
            <Button variant="ghost" size="sm" className="text-body">
              {BUILDER.settings}
            </Button>
          }
          exam={exam}
          onSave={(changes) => store.updateDetails(changes)}
        />
        <Button asChild variant="ghost" size="sm" className="text-body">
          <Link href={`/exams/${exam.id}/preview`} onClick={(event) => void leave(event)}>
            {BUILDER.preview}
          </Link>
        </Button>
        <Button asChild size="sm" className="px-[18px] text-body">
          <Link href={`/exams/${exam.id}/publish`} onClick={(event) => void leave(event)}>
            {BUILDER.publish}
          </Link>
        </Button>
      </FocusHeader>

      <div className="mx-auto flex w-full max-w-[1276px] flex-col gap-7 px-4 pt-6 pb-14 md:px-7 md:pt-8 lg:flex-row lg:items-start">
        <main className="flex min-w-0 flex-1 flex-col gap-3.5">
          <div className="mb-1.5 flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1
                ref={titleRef}
                tabIndex={-1}
                className="text-page-title-sm wrap-anywhere outline-none md:text-[30px] md:leading-[1.15]"
              >
                {exam.title}
              </h1>
              <div className="mt-2.5 flex flex-wrap gap-x-[18px] gap-y-1 text-body text-foreground-sub">
                <Stat count={questions.length} noun="question" />
                <Stat count={points} noun="point" />
                <Stat count={Math.round(exam.timeLimitSec / 60)} noun="minute" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="secondary" size="sm" className="rounded-[10px] text-body">
                <Link href={importPath(exam.id)} onClick={(event) => void leave(event)}>
                  <FileUp aria-hidden="true" />
                  {BUILDER.importQuestions}
                </Link>
              </Button>
              <AddQuestionMenu disabled={isAdding} onAdd={(type) => void addQuestion(type)} />
            </div>
          </div>

          {questions.length === 0 ? (
            <div className="rounded-card border bg-card">
              <EmptyState
                icon={ListChecks}
                title={BUILDER.empty.title}
                description={BUILDER.empty.description}
              />
            </div>
          ) : (
            <QuestionList
              questions={questions}
              issues={issues}
              editingId={editingId}
              store={store}
              onToggle={toggle}
              onDuplicate={duplicate}
              onDelete={setDeletingId}
            />
          )}
        </main>

        <aside className="flex flex-col gap-3.5 lg:sticky lg:top-[88px] lg:w-[300px] lg:shrink-0">
          <PublishChecklist rows={rows} issueCount={issues.length} />
          <DeliveryCard
            delivery={exam.delivery}
            onChange={(changes) => store.setDelivery(changes)}
          />
        </aside>
      </div>

      <ConfirmDialog
        open={deletingId !== null}
        onOpenChange={(open) => !open && setDeletingId(null)}
        title={QUESTION.deleteDialog.title}
        description={QUESTION.deleteDialog.description(deletingNumber)}
        confirmLabel={QUESTION.deleteDialog.confirm}
        variant="danger"
        onConfirm={confirmDelete}
        onCloseAutoFocus={(event) => {
          // The deleted card's button is gone, so the focus goes to the top of the list.
          if (!isDeleted.current) return;
          isDeleted.current = false;
          event.preventDefault();
          titleRef.current?.focus();
        }}
      />
    </>
  );
}

function Stat({ count, noun }: { count: number; noun: string }) {
  return (
    <span>
      <strong className="font-bold text-foreground">{count.toLocaleString('en')}</strong>{' '}
      {count === 1 ? noun : `${noun}s`}
    </span>
  );
}
