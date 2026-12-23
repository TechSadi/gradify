'use client';

import type { ImportJobView } from '@gradify/shared';
import { CircleCheck, FileQuestion, LoaderCircle, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { messageOf } from '@/features/auth/formErrors';
import { FormAlert } from '@/features/auth/FormAlert';
import { builderPath, importPath } from '@/features/exams/examDisplay';
import { cn } from '@/lib/utils';
import { useAddToExam, useDraftActions, useImportDrafts, useRetryImport } from './api';
import { DraftCard, type DraftCardHandle } from './DraftCard';
import { IMPORT } from './messages';
import { PageViewer } from './PageViewer';
import { ReviewFooter } from './ReviewFooter';

const { review: copy } = IMPORT;

/**
 * Step 3 of an import (DESIGN-NOTES 2.2 row 12): the banner, the original page beside the drafts,
 * and the footer that adds the approved ones to the exam. A failed import with drafts opens here
 * too, with a banner that says it stopped early.
 */
export function ReviewScreen({ job }: { job: ImportJobView }) {
  const router = useRouter();
  const { data: drafts, error, refetch } = useImportDrafts(job.id);
  const actions = useDraftActions(job.id);
  const addToExam = useAddToExam(job.id);
  const retry = useRetryImport(job.id);
  const stopped = job.status === 'failed';

  const [chosenId, setChosenId] = useState<string | null>(null);
  const [page, setPage] = useState<number | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [footerError, setFooterError] = useState<string | null>(null);
  const [isApprovingAll, setIsApprovingAll] = useState(false);
  const cards = useRef(new Map<string, DraftCardHandle>());
  const listTitleRef = useRef<HTMLHeadingElement>(null);
  const isRemoved = useRef(false);

  const list = useMemo(() => drafts ?? [], [drafts]);
  const selected = list.find(({ id }) => id === chosenId) ?? list[0];
  const shownPage = page ?? selected?.page ?? 1;
  const approved = list.filter(({ status }) => status === 'approved').length;
  const numberOf = (id: string | null) => list.findIndex((draft) => draft.id === id) + 1;

  const select = (draftId: string) => {
    if (draftId === selected?.id && page === null) return;
    setChosenId(draftId);
    // The viewer follows the selected question.
    setPage(null);
  };
  /** From a box on the page: the card comes into view. */
  const selectFromPage = (draftId: string) => {
    select(draftId);
    const card = cards.current.get(draftId);
    card?.focus();
    document
      .querySelector(`[data-draft="${draftId}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  /** Every edit still waiting is saved before the footer acts on the drafts. */
  const flushAll = () => Promise.all([...cards.current.values()].map((card) => card.flush()));

  const approveAll = async () => {
    setFooterError(null);
    setIsApprovingAll(true);
    try {
      await flushAll();
      const result = await actions.approveAll();
      setAnnouncement(copy.footer.approvedAll(result.approved, result.needsFixing));
    } catch (failure) {
      setFooterError(messageOf(failure));
    } finally {
      setIsApprovingAll(false);
    }
  };

  const add = async () => {
    setFooterError(null);
    try {
      await flushAll();
      const result = await addToExam.mutateAsync();
      router.push(builderPath(result.examId));
    } catch (failure) {
      setFooterError(messageOf(failure));
    }
  };

  const removingNumber = numberOf(removingId);
  const confirmRemove = async () => {
    if (!removingId) return;
    setRemoveError(null);
    try {
      await actions.remove(removingId);
    } catch (failure) {
      setRemoveError(messageOf(failure));
      throw failure;
    }
    cards.current.delete(removingId);
    isRemoved.current = true;
    setAnnouncement(copy.remove.done(removingNumber));
    if (chosenId === removingId) setChosenId(null);
    setRemovingId(null);
  };

  const attention = stopped || job.needsAttention > 0;
  const BannerIcon = attention ? TriangleAlert : CircleCheck;

  return (
    <section aria-label={IMPORT.steps[2]} className="flex flex-col gap-[18px]">
      {/* Read out when a running import ends here. */}
      <div
        role="status"
        className={cn(
          'flex flex-wrap items-start gap-x-3 gap-y-2.5 rounded-card px-4 py-3.5 text-body font-semibold md:px-[18px]',
          attention ? 'bg-warning-soft text-warning-text' : 'bg-success-soft text-success-text',
        )}
      >
        <BannerIcon aria-hidden="true" className="mt-px size-[18px] shrink-0" strokeWidth={1.8} />
        <p className="min-w-0 flex-1">
          {stopped ? copy.stoppedEarly : copy.found(job.draftCount, job.needsAttention)}
        </p>
        {stopped && job.canRetry && !retry.isError && (
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={retry.isPending || undefined}
            onClick={() => !retry.isPending && retry.mutate()}
          >
            {retry.isPending && (
              <LoaderCircle
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            {IMPORT.failed.retry}
          </Button>
        )}
      </div>
      {retry.isError && (
        <p role="alert" className="text-body font-semibold text-danger-text">
          {messageOf(retry.error)}
        </p>
      )}

      {drafts ? (
        drafts.length === 0 ? (
          <div className="rounded-card border bg-card">
            <EmptyState
              icon={FileQuestion}
              title={copy.empty.title}
              description={copy.empty.description}
            >
              <Button asChild variant="secondary">
                <Link href={importPath(job.examId)}>{IMPORT.failed.another}</Link>
              </Button>
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 items-start gap-[18px] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <div className="min-w-0 lg:sticky lg:top-6">
                <PageViewer
                  job={job}
                  page={shownPage}
                  onPageChange={setPage}
                  drafts={drafts}
                  selectedId={selected?.id ?? null}
                  onSelectDraft={selectFromPage}
                />
              </div>
              <section aria-labelledby="drafts-title" className="flex min-w-0 flex-col gap-3">
                <h2
                  id="drafts-title"
                  ref={listTitleRef}
                  tabIndex={-1}
                  className="sr-only focus:not-sr-only focus:outline-none"
                >
                  {copy.draftsLabel}
                </h2>
                {drafts.map((draft, index) => (
                  <div key={draft.id} data-draft={draft.id} className="scroll-mt-24">
                    <DraftCard
                      ref={(card) => {
                        if (card) cards.current.set(draft.id, card);
                        else cards.current.delete(draft.id);
                      }}
                      draft={draft}
                      number={index + 1}
                      isSelected={draft.id === selected?.id}
                      actions={actions}
                      onSelect={select}
                      onRemove={setRemovingId}
                    />
                  </div>
                ))}
              </section>
            </div>
            <ReviewFooter
              approved={approved}
              total={drafts.length}
              isApprovingAll={isApprovingAll}
              isAdding={addToExam.isPending}
              error={footerError}
              onApproveAll={() => void approveAll()}
              onAdd={() => void add()}
            />
          </>
        )
      ) : error ? (
        <LoadError
          title={copy.loadFailed}
          message={messageOf(error)}
          onRetry={() => void refetch()}
        />
      ) : (
        <div role="status">
          <span className="sr-only">{copy.loading}</span>
          <Skeleton className="h-96 rounded-card" />
        </div>
      )}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <ConfirmDialog
        open={removingId !== null}
        onOpenChange={(open) => {
          if (open) return;
          setRemovingId(null);
          setRemoveError(null);
        }}
        title={copy.remove.title}
        description={copy.remove.description(removingNumber)}
        confirmLabel={copy.remove.confirm}
        variant="danger"
        error={removeError && <FormAlert>{removeError}</FormAlert>}
        onConfirm={confirmRemove}
        onCloseAutoFocus={(event) => {
          // The removed card's button is gone, so the focus goes to the top of the list.
          if (!isRemoved.current) return;
          isRemoved.current = false;
          event.preventDefault();
          listTitleRef.current?.focus();
        }}
      />
    </section>
  );
}
