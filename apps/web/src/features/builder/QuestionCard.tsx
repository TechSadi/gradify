'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { QuestionDTO } from '@gradify/shared';
import { CircleAlert, Copy, GripVertical, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AcceptedAnswers } from './AcceptedAnswers';
import { AnswerChoices } from './AnswerChoices';
import type { BuilderStore } from './builderStore';
import { QUESTION, QUESTION_TYPE_LABELS, REORDER } from './messages';
import { QuestionEditor } from './QuestionEditor';

interface QuestionCardProps {
  question: QuestionDTO;
  number: number;
  total: number;
  /** What stops it from being published, one per line: a string, so memo can compare it. */
  warnings: string;
  isEditing: boolean;
  store: BuilderStore;
  onToggle: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

const ACTION = 'size-11 text-muted-foreground md:size-8 md:rounded-[8px] [&_svg]:size-[15px]';

export const QuestionCard = memo(function QuestionCard({
  question,
  number,
  total,
  warnings,
  isEditing,
  store,
  onToggle,
  onDuplicate,
  onDelete,
}: QuestionCardProps) {
  const { id, type, points } = question;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, attributes: { roleDescription: REORDER.role } });
  const toggleLabel = isEditing ? QUESTION.done : QUESTION.edit;

  return (
    <article
      ref={setNodeRef}
      aria-label={QUESTION.label(number)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'flex gap-1.5 rounded-card border bg-card py-4 pr-4 pl-2 md:gap-3 md:py-5 md:pr-[22px] md:pl-3.5',
        warnings && 'border-warning-border',
        isDragging && 'relative z-10 shadow-popover',
      )}
    >
      <div className="flex w-11 shrink-0 flex-col items-center">
        <span
          aria-hidden="true"
          className="pt-0.5 text-[22px] leading-none font-bold tracking-[-0.02em] text-muted-foreground tabular-nums"
        >
          {String(number).padStart(2, '0')}
        </span>
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={REORDER.handle(number)}
          className="mt-1.5 flex size-11 cursor-grab touch-none items-center justify-center rounded-[8px] text-muted-foreground hover:bg-surface active:cursor-grabbing md:size-8"
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-muted-foreground">
            <span className="text-label text-foreground-sub uppercase">
              {QUESTION_TYPE_LABELS[type]}
            </span>
            <span aria-hidden="true">·</span>
            <span>{Number.isNaN(points) ? QUESTION.noPoints : QUESTION.points(points)}</span>
            {question.source === 'import' && (
              <span className="rounded-full bg-sky-soft px-2 py-0.5 font-semibold text-sky-text">
                {QUESTION.imported}
              </span>
            )}
          </div>
          <div className="-mr-2 flex gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={QUESTION.duplicate(number)}
              onClick={() => onDuplicate(id)}
              className={ACTION}
            >
              <Copy aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={QUESTION.delete(number)}
              onClick={() => onDelete(id)}
              className={ACTION}
            >
              <Trash2 aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={isEditing}
              aria-label={QUESTION.toggleEditor(toggleLabel, number)}
              onClick={() => onToggle(id)}
              className="px-2.5 md:h-8 md:rounded-[8px]"
            >
              {toggleLabel}
            </Button>
          </div>
        </div>

        {isEditing ? (
          <QuestionEditor
            question={question}
            number={number}
            total={total}
            onChange={(change) => store.updateQuestion(id, change)}
            onMove={(by) => store.moveQuestion(id, number - 1 + by)}
          >
            {type === 'true_false' && (
              <QuestionAnswers question={question} number={number} store={store} />
            )}
          </QuestionEditor>
        ) : (
          <>
            <p
              className={cn(
                'mt-2.5 mb-3.5 text-[16px] leading-normal font-semibold wrap-anywhere whitespace-pre-line',
                question.stem.trim() === '' && 'text-muted-foreground',
              )}
            >
              {question.stem.trim() || QUESTION.noText}
            </p>
            <QuestionAnswers question={question} number={number} store={store} />
          </>
        )}

        {warnings && (
          <ul
            id={`${id}-warnings`}
            className="mt-3 flex flex-col gap-1.5 text-[13px] font-semibold text-warning-text"
          >
            {warnings.split('\n').map((warning) => (
              <li key={warning} className="flex items-start gap-2">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-[15px] shrink-0" />
                {warning}
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
});

type QuestionAnswersProps = Pick<QuestionCardProps, 'question' | 'number' | 'store'>;

function QuestionAnswers({ question, number, store }: QuestionAnswersProps) {
  if (question.type === 'fill_blank') {
    return <AcceptedAnswers answers={question.correct?.accepted ?? []} />;
  }
  const { id } = question;
  const shared = { name: id, label: QUESTION.correct(number) };
  if (question.type === 'true_false') {
    return (
      <AnswerChoices
        {...shared}
        choices={question.options.map((value) => ({
          key: String(value),
          text: QUESTION.boolean[`${value}`],
        }))}
        correct={question.correct && String(question.correct.value)}
        onSelect={(key) =>
          store.updateQuestion(id, (current) =>
            current.type === 'true_false'
              ? { ...current, correct: { value: key === 'true' } }
              : current,
          )
        }
      />
    );
  }
  return (
    <AnswerChoices
      {...shared}
      choices={question.options.map((option) => ({
        key: option.id,
        text: option.text.trim() || QUESTION.noOptionText,
        isMissing: option.text.trim() === '',
      }))}
      correct={question.correct?.optionId ?? null}
      onSelect={(optionId) =>
        store.updateQuestion(id, (current) =>
          current.type === 'mcq' ? { ...current, correct: { optionId } } : current,
        )
      }
    />
  );
}
