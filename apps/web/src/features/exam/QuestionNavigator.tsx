import type { StudentQuestion } from '@gradify/shared';
import { cn } from '@/lib/utils';
import { type Answers, isAnswered } from './answers';
import { STUDENT_EXAM } from './messages';

interface QuestionNavigatorProps {
  questions: readonly StudentQuestion[];
  /** Index of the question on screen. */
  current: number;
  answers: Answers;
  flagged: ReadonlySet<string>;
  isMonitored: boolean;
  onNavigate: (index: number) => void;
}

/** Every question as a numbered square, under the question. */
export function QuestionNavigator({
  questions,
  current,
  answers,
  flagged,
  isMonitored,
  onNavigate,
}: QuestionNavigatorProps) {
  return (
    <nav
      aria-label={STUDENT_EXAM.navigator}
      className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 border-t bg-card px-4 py-3.5 md:px-8"
    >
      <ol className="flex flex-wrap justify-center gap-2">
        {questions.map(({ id, number }, index) => {
          const hasAnswer = isAnswered(answers[id]);
          const isFlagged = flagged.has(id);
          const isCurrent = index === current;
          return (
            <li key={id}>
              <button
                type="button"
                aria-label={STUDENT_EXAM.navigate(number, hasAnswer, isFlagged)}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onNavigate(index)}
                className={cn(
                  'relative size-11 rounded-segment border text-[13px] font-semibold md:size-[34px]',
                  isCurrent
                    ? 'border-primary bg-primary text-primary-foreground'
                    : hasAnswer
                      ? 'bg-sky-soft'
                      : 'border-dashed border-outline text-muted-foreground',
                )}
              >
                {number}
                {isFlagged && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-[3px] -right-[3px] size-3 rounded-full border-2 border-card bg-warning"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {isMonitored && <p className="text-meta text-muted-foreground">{STUDENT_EXAM.monitored}</p>}
    </nav>
  );
}
