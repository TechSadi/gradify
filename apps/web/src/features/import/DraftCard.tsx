'use client';

import {
  type ImportDraftUpdate,
  type ImportDraftView,
  type QuestionDTO,
  validateQuestion,
} from '@gradify/shared';
import { CircleCheck, LoaderCircle } from 'lucide-react';
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { QUESTION_TYPE_LABELS } from '@/features/builder/messages';
import { type QuestionChange, QuestionCardBody } from '@/features/builder/QuestionCardBody';
import { hasValidPoints } from '@/features/builder/questionDraft';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { DraftBadges, shownFlags } from './DraftBadges';
import { IMPORT } from './messages';

const { card: copy } = IMPORT.review;

/** Typing saves after a short pause; a picked answer saves at once. */
export const DRAFT_SAVE_DELAY_MS = 600;

/** The builder's question, from a draft. */
export function toQuestion(draft: ImportDraftView): QuestionDTO {
  const {
    position: _position,
    page: _page,
    bbox: _bbox,
    rawText: _rawText,
    confidence: _confidence,
    flags: _flags,
    status: _status,
    questionId: _questionId,
    ...content
  } = draft;
  return { ...content, source: 'import' };
}

/** What PATCH sends: every field of the question, with points only once they are valid. */
function toUpdate(question: QuestionDTO): ImportDraftUpdate {
  const { id: _id, source: _source, points, ...content } = question;
  return hasValidPoints(question) ? { ...content, points } : content;
}

/** Issues the API sent back with IMPORT_DRAFT_INVALID, if it is that error. */
function issuesOf(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.code !== 'IMPORT_DRAFT_INVALID') return null;
  const issues = (error.details as { issues?: unknown } | undefined)?.issues;
  return Array.isArray(issues) && issues.every((issue) => typeof issue === 'string')
    ? issues
    : [error.message];
}

export interface DraftActions {
  update: (draftId: string, body: ImportDraftUpdate) => Promise<unknown>;
  approve: (draftId: string) => Promise<unknown>;
}

export interface DraftCardHandle {
  /** Sends an edit that is still waiting. Rejects when it can't be saved. */
  flush: () => Promise<void>;
  focus: () => void;
}

interface DraftCardProps {
  draft: ImportDraftView;
  number: number;
  isSelected: boolean;
  actions: DraftActions;
  onSelect: (draftId: string) => void;
  onRemove: (draftId: string) => void;
  ref?: Ref<DraftCardHandle>;
}

/**
 * One question found in the file (DESIGN-NOTES 2.2 row 12): its badges, the question with its
 * correct answer, and Edit, Remove and Approve. Edits save by themselves.
 */
export function DraftCard({
  draft,
  number,
  isSelected,
  actions,
  onSelect,
  onRemove,
  ref,
}: DraftCardProps) {
  // The card's own copy: the cache only has what the API last saved.
  const [question, setQuestion] = useState(() => toQuestion(draft));
  const [isEditing, setIsEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<string[] | null>(null);
  const [isApproving, setIsApproving] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const latest = useRef(question);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDirty = useRef(false);

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!isDirty.current) return;
    isDirty.current = false;
    try {
      await actions.update(draft.id, toUpdate(latest.current));
      setSaveError(null);
    } catch (error) {
      isDirty.current = true;
      setSaveError(messageOf(error));
      throw error;
    }
  }, [actions, draft.id]);

  useImperativeHandle(
    ref,
    () => ({
      flush: save,
      focus: () => articleRef.current?.focus({ preventScroll: true }),
    }),
    [save],
  );

  // An edit still waiting is sent when the card goes away.
  useEffect(
    () => () => {
      if (timer.current) void save().catch(() => {});
    },
    [save],
  );

  const change = (update: QuestionChange, delay: number) => {
    const next = update(latest.current);
    latest.current = next;
    setQuestion(next);
    setServerIssues(null);
    setActionError(null);
    isDirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    if (delay === 0) void save().catch(() => {});
    else timer.current = setTimeout(() => void save().catch(() => {}), delay);
  };

  const approve = async () => {
    if (isApproving) return;
    setActionError(null);
    setIsApproving(true);
    try {
      await save();
      await actions.approve(draft.id);
      setServerIssues(null);
      // The button becomes the "Approved" pill: the focus stays on the card.
      articleRef.current?.focus({ preventScroll: true });
    } catch (error) {
      const issues = issuesOf(error);
      if (issues) setServerIssues(issues);
      else if (!isDirty.current) setActionError(messageOf(error));
    } finally {
      setIsApproving(false);
    }
  };

  const warnings = [
    ...new Set([...validateQuestion(question, number), ...(serverIssues ?? [])]),
  ].join('\n');
  const isApproved = draft.status === 'approved';
  const isFlagged = shownFlags(draft.flags).length > 0 && !isApproved;
  const toggleLabel = isEditing ? copy.done : copy.edit;
  const errorId = `${draft.id}-error`;
  const error = saveError ? copy.saveFailed(saveError) : actionError;

  return (
    <article
      ref={articleRef}
      tabIndex={-1}
      aria-label={copy.label(number)}
      aria-current={isSelected ? 'true' : undefined}
      onClickCapture={() => onSelect(draft.id)}
      onFocusCapture={() => onSelect(draft.id)}
      className={cn(
        'scroll-mt-24 rounded-card bg-card px-4 py-4 outline-none md:px-[18px]',
        isFlagged || warnings ? 'border-2 border-amber' : 'border',
        isSelected && 'ring-2 ring-sky ring-offset-2 ring-offset-background',
      )}
    >
      <QuestionCardBody
        question={question}
        number={number}
        warnings={warnings}
        isEditing={isEditing}
        compact
        onChange={(update) => change(update, DRAFT_SAVE_DELAY_MS)}
        onSelectCorrect={(update) => change(update, 0)}
        header={
          <h3 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
            {copy.heading(number, QUESTION_TYPE_LABELS[question.type])}
          </h3>
        }
        actions={<DraftBadges flags={draft.flags} />}
        footer={
          <>
            {error && (
              <div
                id={errorId}
                role="alert"
                className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-semibold text-danger-text"
              >
                <p className="min-w-0 wrap-anywhere">{error}</p>
                {saveError && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-2 text-danger-text"
                    onClick={() => void save().catch(() => {})}
                  >
                    {copy.retrySave}
                  </Button>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                aria-expanded={isEditing}
                aria-label={copy.toggleEditor(toggleLabel, number)}
                onClick={() => setIsEditing((open) => !open)}
              >
                {toggleLabel}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                aria-label={copy.removeLabel(number)}
                onClick={() => onRemove(draft.id)}
              >
                {copy.remove}
              </Button>
              {isApproved ? (
                <span className="inline-flex h-11 items-center gap-1.5 rounded-full bg-success-soft px-3.5 text-[13px] font-semibold text-success-text md:h-[38px]">
                  <CircleCheck aria-hidden="true" className="size-4" />
                  {copy.approved}
                </span>
              ) : (
                <Button
                  size="sm"
                  aria-label={copy.approveLabel(number)}
                  aria-describedby={error ? errorId : undefined}
                  aria-disabled={isApproving || undefined}
                  onClick={() => void approve()}
                >
                  {isApproving && (
                    <LoaderCircle
                      aria-hidden="true"
                      className="animate-spin motion-reduce:animate-none"
                    />
                  )}
                  {copy.approve}
                </Button>
              )}
            </div>
          </>
        }
      />
    </article>
  );
}
