import type { SessionResults } from '@gradify/shared';
import { QUESTION_TYPE_LABELS } from '@/features/builder/messages';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  byDifficulty,
  formatDiscrimination,
  formatDuration,
  formatPercent,
  formatWrongAnswer,
} from './format';
import { RESULTS } from './messages';

const { questions: COPY } = RESULTS;

/**
 * The Questions tab (tpl-Results): every question, hardest first, as aggregates only. Keeps its
 * columns on phones and scrolls sideways inside its card (DESIGN-NOTES 4.3).
 */
export function QuestionsTab({ questions }: { questions: SessionResults['questions'] }) {
  const rows = byDifficulty(questions);
  const isDiscriminationLater = rows.some((q) => q.discrimination === null);
  return (
    <div className="flex flex-col gap-2.5">
      <section className="overflow-hidden rounded-card border bg-card">
        <Table label={COPY.label} className="min-w-[760px]">
          <TableHeader>
            <TableRow>
              <TableHead>{COPY.columns.question}</TableHead>
              <TableHead>{COPY.columns.type}</TableHead>
              <TableHead className="w-[200px]">{COPY.columns.correct}</TableHead>
              <TableHead>{COPY.columns.discrimination}</TableHead>
              <TableHead>{COPY.columns.averageTime}</TableHead>
              <TableHead>{COPY.columns.commonWrong}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((q) => (
              <TableRow key={q.questionId}>
                <TableCell className="max-w-[320px] text-foreground-sub">
                  <span className="line-clamp-2">
                    <strong className="text-foreground">Q{q.position}</strong> {q.title}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-foreground-sub">
                  {QUESTION_TYPE_LABELS[q.type]}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <div aria-hidden="true" className="h-2 flex-1 rounded-full bg-track">
                      <div
                        data-fill
                        style={{ width: `${q.percentCorrect ?? 0}%` }}
                        className="h-2 rounded-full bg-sky"
                      />
                    </div>
                    <span className="w-[38px] font-bold tabular-nums">
                      {formatPercent(q.percentCorrect)}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-foreground-sub tabular-nums">
                  {formatDiscrimination(q.discrimination)}
                </TableCell>
                <TableCell className="text-foreground-sub tabular-nums">
                  {formatDuration(q.averageTimeSec)}
                </TableCell>
                <TableCell className="max-w-[260px] break-words text-foreground-sub">
                  {formatWrongAnswer(q.type, q.commonWrongAnswer)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {isDiscriminationLater && (
        <p className="text-meta text-muted-foreground">{COPY.discriminationLater}</p>
      )}
    </div>
  );
}
