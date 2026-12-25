import type { SessionResults } from '@gradify/shared';
import { useId } from 'react';
import { hardestQuestions } from './format';
import { RESULTS } from './messages';

const { hardest: COPY } = RESULTS;

/** The four questions the fewest students got right, with the share that did. */
export function HardestQuestions({ questions }: { questions: SessionResults['questions'] }) {
  const titleId = useId();
  const rows = hardestQuestions(questions);
  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 flex-[2_1_320px] rounded-card border bg-card p-5"
    >
      <h2 id={titleId} className="mb-1 text-[15px] font-bold">
        {COPY.title}
      </h2>
      <p className="mb-3 text-[13px] text-muted-foreground">{COPY.sub}</p>
      <ul>
        {rows.map(({ questionId, position, title, percentCorrect }) => (
          <li key={questionId} className="border-t py-2.5">
            <div className="flex justify-between gap-2.5 text-[13px]">
              <span className="min-w-0 truncate text-foreground-sub">
                <strong className="text-foreground">Q{position}</strong> <span>{title}</span>
              </span>
              <strong className="shrink-0 tabular-nums">{percentCorrect}%</strong>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-2 rounded-full bg-sky-soft">
              <div
                data-fill
                style={{ width: `${percentCorrect}%` }}
                className="h-2 rounded-full bg-sky"
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
