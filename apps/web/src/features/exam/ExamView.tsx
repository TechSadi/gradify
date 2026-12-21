import type { AnswerResponse, StudentQuestion } from '@gradify/shared';
import { type ReactNode, useEffect, useRef } from 'react';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { Button } from '@/components/ui/button';
import { type Answers, isAnswered } from './answers';
import { STUDENT_EXAM } from './messages';
import { QuestionCard } from './QuestionCard';
import { QuestionNavigator } from './QuestionNavigator';

interface ExamViewProps {
  title: string;
  /** At least one. */
  questions: readonly StudentQuestion[];
  /** Index of the question on screen. */
  current: number;
  answers: Answers;
  /** Question ids. */
  flagged: ReadonlySet<string>;
  isMonitored: boolean;
  /**
   * The timer pill (and its mute button). A slot, so the per-second updates re-render only the
   * pill and never the question.
   */
  timer: ReactNode;
  /** Before the theme toggle, such as whether the answers are saved. */
  status?: ReactNode;
  /** No more changes: the options, the answer box, the flag and Previous / Next are disabled. */
  locked?: boolean;
  /** Above everything, such as the Preview ribbon. */
  ribbon?: ReactNode;
  /** Below the header, in the page flow, such as the lost connection. */
  banner?: ReactNode;
  onNavigate: (index: number) => void;
  onAnswer: (questionId: string, response: AnswerResponse) => void;
  onFlag: (questionId: string, isFlagged: boolean) => void;
  onReview: () => void;
}

/**
 * The student exam screen (DESIGN-NOTES 2.3 row 19). It only shows what it is given, so the
 * teacher's preview and the real exam look the same. Students load it on phones: keep dialogs
 * and data fetching out of it.
 */
export function ExamView({
  title,
  questions,
  current,
  answers,
  flagged,
  isMonitored,
  timer,
  status,
  locked = false,
  ribbon,
  banner,
  onNavigate,
  onAnswer,
  onFlag,
  onReview,
}: ExamViewProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shown = useRef(current);
  // Another question opened: screen readers start reading it, and the page scrolls back up.
  useEffect(() => {
    if (shown.current === current) return;
    shown.current = current;
    headingRef.current?.focus();
  }, [current]);

  const question = questions[current];
  if (!question) return null;
  const answered = questions.filter(({ id }) => isAnswered(answers[id])).length;
  const isLast = current === questions.length - 1;

  return (
    <div className="flex min-h-dvh flex-col">
      {ribbon}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 md:px-8 md:py-4">
        <div className="flex max-w-full min-w-0 items-center gap-3">
          <Logo size={26} />
          <span aria-hidden="true" className="h-[18px] w-px shrink-0 bg-border" />
          <span className="min-w-0 truncate text-body text-foreground-sub">{title}</span>
        </div>
        <div className="ml-auto flex items-center gap-2 md:gap-3">
          {status}
          <ThemeToggle variant="square" />
          {timer}
        </div>
      </header>
      <div
        role="progressbar"
        aria-label={STUDENT_EXAM.answered}
        aria-valuemin={0}
        aria-valuemax={questions.length}
        aria-valuenow={answered}
        className="h-[3px] bg-track"
      >
        <div
          className="h-full bg-amber transition-[width] duration-150"
          style={{ width: `${(answered / questions.length) * 100}%` }}
        />
      </div>
      {banner}

      <main className="mx-auto w-full max-w-[820px] flex-1 px-4 pt-[22px] pb-7 md:px-6 md:pt-11">
        <QuestionCard
          key={question.id}
          question={question}
          total={questions.length}
          response={answers[question.id]}
          isFlagged={flagged.has(question.id)}
          disabled={locked}
          headingRef={headingRef}
          onAnswer={(response) => onAnswer(question.id, response)}
          onFlag={(isFlagged) => onFlag(question.id, isFlagged)}
        />
        <div className="mt-9 flex items-center justify-between gap-3">
          <Button
            variant="secondary"
            disabled={locked || current === 0}
            onClick={() => onNavigate(current - 1)}
            className="h-12 text-[15px] md:h-12"
          >
            {STUDENT_EXAM.previous}
          </Button>
          <Button
            disabled={locked}
            onClick={() => (isLast ? onReview() : onNavigate(current + 1))}
            className="h-12 px-[26px] text-[15px] md:h-12"
          >
            {isLast ? STUDENT_EXAM.review : STUDENT_EXAM.next}
          </Button>
        </div>
      </main>

      <QuestionNavigator {...{ questions, current, answers, flagged, isMonitored, onNavigate }} />
    </div>
  );
}
