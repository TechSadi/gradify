'use client';

import type { StudentQuestion } from '@gradify/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { type Answers, isAnswered } from './answers';
import { STUDENT_EXAM } from './messages';

interface SubmitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  questions: readonly StudentQuestion[];
  answers: Answers;
  flagged: ReadonlySet<string>;
  /** Closes the dialog and opens the question at this index. */
  onJump: (index: number) => void;
  onConfirm: () => void;
}

interface Listed {
  index: number;
  number: number;
}

function JumpList({
  title,
  items,
  onJump,
}: {
  title: string;
  items: Listed[];
  onJump: (index: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-[14px] font-semibold">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {items.map(({ index, number }) => (
          <li key={index}>
            <button
              type="button"
              onClick={() => onJump(index)}
              className="flex min-h-11 items-center rounded-full border px-3.5 text-[13px] font-semibold text-sky-text hover:bg-surface md:min-h-9"
            >
              {STUDENT_EXAM.submit.jump(number)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Review and submit": unanswered and flagged questions, then Submit exam. */
export function SubmitDialog({
  open,
  onOpenChange,
  questions,
  answers,
  flagged,
  onJump,
  onConfirm,
}: SubmitDialogProps) {
  const listed = questions.map(({ id, number }, index) => ({ id, number, index }));
  const unanswered = listed.filter(({ id }) => !isAnswered(answers[id]));
  const flaggedItems = listed.filter(({ id }) => flagged.has(id));
  const answered = questions.length - unanswered.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{STUDENT_EXAM.submit.title}</DialogTitle>
          <DialogDescription>
            {STUDENT_EXAM.submit.answered(answered, questions.length)}
          </DialogDescription>
        </DialogHeader>
        {unanswered.length === 0 && flaggedItems.length === 0 ? (
          <p className="text-body">{STUDENT_EXAM.submit.allAnswered}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <JumpList
              title={STUDENT_EXAM.submit.unanswered(unanswered.length)}
              items={unanswered}
              onJump={onJump}
            />
            <JumpList
              title={STUDENT_EXAM.submit.flagged(flaggedItems.length)}
              items={flaggedItems}
              onJump={onJump}
            />
          </div>
        )}
        <p className="text-meta text-muted-foreground">{STUDENT_EXAM.submit.note}</p>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">{STUDENT_EXAM.submit.cancel}</Button>
          </DialogClose>
          <Button onClick={onConfirm}>{STUDENT_EXAM.submit.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
