'use client';

import type { QuestionDTO } from '@gradify/shared';
import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { AcceptedAnswers } from './AcceptedAnswers';
import { AnswerChoices } from './AnswerChoices';
import { QUESTION } from './messages';
import { QuestionEditor } from './QuestionEditor';

export type QuestionChange = (question: QuestionDTO) => QuestionDTO;

export interface QuestionCardBodyProps {
  question: QuestionDTO;
  number: number;
  /** What stops it from being used, one per line. Empty when there is nothing to fix. */
  warnings: string;
  isEditing: boolean;
  /** Edits from the editor fields. */
  onChange: (change: QuestionChange) => void;
  /** A correct answer picked on the card. Defaults to onChange. */
  onSelectCorrect?: (change: QuestionChange) => void;
  /** The left of the top row: type, points, chips. */
  header: ReactNode;
  /** The right of the top row. */
  actions?: ReactNode;
  /** Under the warnings. */
  footer?: ReactNode;
  /** The editor's Move up / Move down, only where questions can be reordered. */
  move?: { total: number; onMove: (by: -1 | 1) => void };
  /** Smaller text and two-column options (the import review). */
  compact?: boolean;
}

/**
 * The inside of a question card, without dragging or a store: the top row, the question (or its
 * editor) and the warnings. The builder's card and the import review's draft card share it.
 */
export function QuestionCardBody({
  question,
  number,
  warnings,
  isEditing,
  onChange,
  onSelectCorrect = onChange,
  header,
  actions,
  footer,
  move,
  compact = false,
}: QuestionCardBodyProps) {
  const answers = (
    <QuestionAnswers
      question={question}
      number={number}
      compact={compact}
      onSelect={onSelectCorrect}
    />
  );

  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {header}
        {actions}
      </div>

      {isEditing ? (
        <QuestionEditor
          question={question}
          number={number}
          onChange={onChange}
          {...(move ? { total: move.total, onMove: move.onMove } : {})}
        >
          {question.type === 'true_false' && answers}
        </QuestionEditor>
      ) : (
        <>
          <p
            className={cn(
              'leading-normal font-semibold wrap-anywhere whitespace-pre-line',
              compact ? 'mt-2 mb-2.5 text-[15px]' : 'mt-2.5 mb-3.5 text-[16px]',
              question.stem.trim() === '' && 'text-muted-foreground',
            )}
          >
            {question.stem.trim() || QUESTION.noText}
          </p>
          {answers}
        </>
      )}

      {warnings && (
        <ul
          id={`${question.id}-warnings`}
          className="mt-3 flex flex-col gap-1.5 text-[13px] font-semibold text-warning-text"
        >
          {warnings.split('\n').map((warning) => (
            <li key={warning} className="flex items-start gap-2">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-[15px] shrink-0" />
              <span className="min-w-0 wrap-anywhere">{warning}</span>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </div>
  );
}

interface QuestionAnswersProps {
  question: QuestionDTO;
  number: number;
  compact: boolean;
  onSelect: (change: QuestionChange) => void;
}

function QuestionAnswers({ question, number, compact, onSelect }: QuestionAnswersProps) {
  if (question.type === 'fill_blank') {
    return <AcceptedAnswers answers={question.correct?.accepted ?? []} />;
  }
  const shared = { name: question.id, label: QUESTION.correct(number), compact };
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
          onSelect((current) =>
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
        onSelect((current) =>
          current.type === 'mcq' ? { ...current, correct: { optionId } } : current,
        )
      }
    />
  );
}
