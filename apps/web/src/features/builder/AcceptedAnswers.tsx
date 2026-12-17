import { QUESTION } from './messages';

export const ACCEPTED_CHIP =
  'max-w-full min-w-0 rounded-[8px] border border-success-border bg-success-soft px-2.5 py-[3px] text-[13px] font-semibold text-success-text';

/** "Accepted: log n, logn" on a fill-in-the-blank card. */
export function AcceptedAnswers({ answers }: { answers: readonly string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
      <span>{QUESTION.accepted}</span>
      {answers.map((answer) => (
        <span key={answer} className={`${ACCEPTED_CHIP} wrap-anywhere`}>
          {answer}
        </span>
      ))}
    </div>
  );
}
