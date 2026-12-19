// @vitest-environment jsdom
import { toStudentQuestion } from '@gradify/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MCQ, TRUE_FALSE } from '@/test/fixtures';
import { SubmitDialog } from './SubmitDialog';

const questions = [MCQ, TRUE_FALSE].map((question, index) =>
  toStudentQuestion(question, index + 1),
);

function open(flagged: string[]) {
  render(
    <SubmitDialog
      open
      onOpenChange={vi.fn()}
      questions={questions}
      answers={{ [MCQ.id]: { optionId: 'o2' }, [TRUE_FALSE.id]: { value: true } }}
      flagged={new Set(flagged)}
      onJump={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );
  return screen.getByRole('dialog', { name: 'Submit your exam?' });
}

describe('SubmitDialog', () => {
  it('says every question is answered, and still lists the flagged ones', () => {
    const dialog = open([TRUE_FALSE.id]);
    expect(dialog.textContent).toContain('2 of 2 answered');
    expect(dialog.textContent).toContain('You have answered every question.');
    expect(dialog.textContent).toContain('1 flagged');
    expect(screen.getByRole('button', { name: 'Question 2' })).toBeDefined();
    expect(dialog.textContent).not.toContain('unanswered');
  });

  it('shows only the note when nothing is unanswered or flagged', () => {
    const dialog = open([]);
    expect(dialog.textContent).toContain('You have answered every question.');
    expect(dialog.textContent).not.toContain('flagged');
  });
});
