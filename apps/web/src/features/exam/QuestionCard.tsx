import {
  type AnswerResponse,
  MAX_BLANK_ANSWER_LENGTH,
  type StudentQuestion,
} from '@gradify/shared';
import { Flag } from 'lucide-react';
import type { Ref } from 'react';
import { cn } from '@/lib/utils';
import { STUDENT_EXAM } from './messages';

interface QuestionCardProps {
  question: StudentQuestion;
  total: number;
  response: AnswerResponse | undefined;
  isFlagged: boolean;
  /** Time is up or the exam is being submitted: nothing can change. */
  disabled?: boolean;
  /** The question text, to move the focus to when another question opens. */
  headingRef?: Ref<HTMLHeadingElement>;
  onAnswer: (response: AnswerResponse) => void;
  onFlag: (isFlagged: boolean) => void;
}

/** One question as a student answers it. Give it the question's id as `key`. */
export function QuestionCard({
  question,
  total,
  response,
  isFlagged,
  disabled = false,
  headingRef,
  onAnswer,
  onFlag,
}: QuestionCardProps) {
  const { number, type, stem } = question;
  return (
    <article aria-labelledby="question-stem">
      <div className="mb-[18px] flex items-center justify-between gap-3">
        <p className="text-label text-muted-foreground uppercase">
          {STUDENT_EXAM.position(number, total)} · {STUDENT_EXAM.types[type]}
        </p>
        <button
          type="button"
          aria-pressed={isFlagged}
          disabled={disabled}
          onClick={() => onFlag(!isFlagged)}
          className={cn(
            'flex h-11 shrink-0 items-center gap-2 rounded-segment border px-3 text-[13px] font-semibold disabled:opacity-50 md:h-[34px]',
            isFlagged
              ? 'border-warning-border bg-warning-soft text-warning-text'
              : 'text-foreground-sub hover:bg-surface',
          )}
        >
          <Flag aria-hidden="true" className="size-[15px]" />
          {isFlagged ? STUDENT_EXAM.flagged : STUDENT_EXAM.flag}
        </button>
      </div>
      <h1
        id="question-stem"
        ref={headingRef}
        tabIndex={-1}
        className="mb-[30px] text-question-sm wrap-anywhere whitespace-pre-line outline-none md:text-question"
      >
        {stem}
      </h1>
      {type === 'fill_blank' ? (
        <BlankAnswer
          value={response && 'text' in response ? response.text : ''}
          disabled={disabled}
          onChange={(text) => onAnswer({ text })}
        />
      ) : (
        <Choices question={question} response={response} disabled={disabled} onAnswer={onAnswer} />
      )}
    </article>
  );
}

interface Choice {
  key: string;
  text: string;
  isChosen: boolean;
  response: AnswerResponse;
}

function choicesOf(question: StudentQuestion, response: AnswerResponse | undefined): Choice[] {
  if (question.type === 'true_false') {
    return [true, false].map((value) => ({
      key: String(value),
      text: STUDENT_EXAM.boolean[value ? 'true' : 'false'],
      isChosen: response !== undefined && 'value' in response && response.value === value,
      response: { value },
    }));
  }
  return (question.options ?? []).map(({ id, text }) => ({
    key: id,
    text,
    isChosen: response !== undefined && 'optionId' in response && response.optionId === id,
    response: { optionId: id },
  }));
}

/** Lettered cards. Real radios, so the arrow keys and Space work. */
function Choices({
  question,
  response,
  disabled,
  onAnswer,
}: Pick<QuestionCardProps, 'question' | 'response' | 'disabled' | 'onAnswer'>) {
  return (
    <div role="radiogroup" aria-labelledby="question-stem" className="flex flex-col gap-2.5">
      {choicesOf(question, response).map((choice, index) => (
        <label
          key={choice.key}
          className="group relative flex min-h-[62px] cursor-pointer items-center has-disabled:cursor-not-allowed has-disabled:opacity-60 gap-4 rounded-option border-[1.5px] bg-card px-[18px] py-3 text-option transition-colors duration-150 hover:border-outline has-checked:border-sky-strong has-checked:bg-sky-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
        >
          <input
            type="radio"
            name={question.id}
            checked={choice.isChosen}
            disabled={disabled}
            onChange={() => onAnswer(choice.response)}
            className="absolute size-px opacity-0"
          />
          <span
            aria-hidden="true"
            className="flex size-[30px] shrink-0 items-center justify-center rounded-[8px] bg-neutral-soft text-[13px] font-bold text-foreground-sub group-has-checked:bg-sky-strong group-has-checked:text-primary-foreground"
          >
            {String.fromCharCode(65 + index)}
          </span>
          <span className="min-w-0 wrap-anywhere">{choice.text}</span>
        </label>
      ))}
    </div>
  );
}

function BlankAnswer({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (text: string) => void;
}) {
  return (
    <div>
      <label htmlFor="blank-answer" className="mb-2 block text-[13px] text-muted-foreground">
        {STUDENT_EXAM.yourAnswer}
      </label>
      <input
        id="blank-answer"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        placeholder={STUDENT_EXAM.answerPlaceholder}
        maxLength={MAX_BLANK_ANSWER_LENGTH}
        // The browser must not suggest or correct an answer.
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className="h-[58px] w-full max-w-[440px] rounded-input border border-input-border bg-card px-[18px] text-option placeholder:text-muted-foreground disabled:opacity-60"
      />
    </div>
  );
}
