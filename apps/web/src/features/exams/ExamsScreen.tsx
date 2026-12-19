'use client';

import type { ExamDTO } from '@gradify/shared';
import { Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { LoadError } from '@/components/common/LoadError';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { FormAlert } from '@/features/auth/FormAlert';
import { messageOf } from '@/features/auth/formErrors';
import { useDeleteExam, useExams } from './api';
import { ExamCard } from './ExamCard';
import { filterExams } from './examDisplay';
import { ExamsEmpty } from './ExamsEmpty';
import { ExamTabs } from './ExamTabs';
import { EXAM_TABS, EXAMS, type ExamTab } from './messages';
import { NewExamButtons } from './NewExamButtons';

const GRID = 'grid gap-4 md:grid-cols-2 lg:grid-cols-3';

/** My exams (DESIGN-NOTES 2.2 row 9): every exam as a card, last edited first. */
export function ExamsScreen() {
  const exams = useExams();
  const [tab, setTab] = useState<ExamTab>('all');
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<ExamDTO | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLElement>(null);

  const askToDelete = (exam: ExamDTO, menuButton: HTMLElement | null) => {
    menuButtonRef.current = menuButton;
    setDeleting(exam);
  };

  return (
    <PageContainer>
      <PageHeader title={EXAMS.title} eyebrow={EXAMS.section}>
        <NewExamButtons />
      </PageHeader>
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as ExamTab)}
        className="flex flex-col gap-[22px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ExamTabs />
          <div className="flex flex-wrap items-center gap-2.5 max-md:w-full">
            <SearchField value={search} onChange={setSearch} />
            <span className="inline-flex h-11 items-center rounded-full border bg-card px-3.5 text-[13px] font-semibold whitespace-nowrap md:h-[38px]">
              {EXAMS.sort}
            </span>
          </div>
        </div>
        {/* Takes the focus when the card that had it is deleted. */}
        <div ref={contentRef} tabIndex={-1} className="outline-none">
          {EXAM_TABS.map(({ id }) => (
            <TabsContent key={id} value={id} className="pt-0">
              {exams.data ? (
                <ExamGrid exams={exams.data} tab={id} search={search} onDelete={askToDelete} />
              ) : exams.isError ? (
                <div className="rounded-card border bg-card">
                  <LoadError
                    title={EXAMS.loadFailed}
                    message={messageOf(exams.error)}
                    onRetry={() => void exams.refetch()}
                  />
                </div>
              ) : (
                <LoadingGrid />
              )}
            </TabsContent>
          ))}
        </div>
      </Tabs>
      <DeleteExamDialog
        exam={deleting}
        onClose={() => setDeleting(null)}
        onClosed={(deleted) => (deleted ? contentRef : menuButtonRef).current?.focus()}
      />
    </PageContainer>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border bg-card px-3.5 text-muted-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring focus-within:outline-solid md:h-10 md:w-[260px] md:flex-none">
      <Search aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">{EXAMS.search}</span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={EXAMS.search}
        className="h-full min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

interface ExamGridProps {
  exams: ExamDTO[];
  tab: ExamTab;
  search: string;
  onDelete: (exam: ExamDTO, menuButton: HTMLElement | null) => void;
}

function ExamGrid({ exams, tab, search, onDelete }: ExamGridProps) {
  const now = new Date();
  const shown = filterExams(exams, tab, search);
  if (shown.length === 0) {
    const reason = exams.length === 0 ? 'none' : search.trim() ? 'search' : 'tab';
    return (
      <div className="rounded-card border bg-card">
        <ExamsEmpty reason={reason} />
      </div>
    );
  }
  return (
    <ul className={GRID}>
      {shown.map((exam) => (
        <li key={exam.id} className="min-w-0">
          <ExamCard exam={exam} now={now} onDelete={(menuButton) => onDelete(exam, menuButton)} />
        </li>
      ))}
    </ul>
  );
}

function LoadingGrid() {
  return (
    <>
      <p role="status" className="sr-only">
        {EXAMS.loading}
      </p>
      <div className={GRID}>
        {[1, 2, 3].map((key) => (
          <div
            key={key}
            className="flex flex-col gap-3.5 rounded-card border bg-card px-5 py-[18px]"
          >
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-4 h-4 w-full" />
          </div>
        ))}
      </div>
    </>
  );
}

interface DeleteExamDialogProps {
  /** The exam to delete, or null while the dialog is closed. */
  exam: ExamDTO | null;
  onClose: () => void;
  /** The dialog is gone: moves the focus. Its opener was a menu, which is gone too. */
  onClosed: (deleted: boolean) => void;
}

function DeleteExamDialog({ exam, onClose, onClosed }: DeleteExamDialogProps) {
  const remove = useDeleteExam();
  // Keeps the title while the dialog fades out.
  const [last, setLast] = useState(exam);
  if (exam && exam !== last) setLast(exam);

  return (
    <ConfirmDialog
      open={exam !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={EXAMS.delete.title}
      description={EXAMS.delete.description(last?.title ?? '')}
      confirmLabel={EXAMS.delete.confirm}
      variant="danger"
      error={remove.isError && <FormAlert>{messageOf(remove.error)}</FormAlert>}
      onConfirm={async () => {
        if (!exam) return;
        await remove.mutateAsync(exam.id);
        toast.success(EXAMS.delete.done);
        onClose();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onClosed(remove.isSuccess);
        remove.reset();
      }}
    />
  );
}
