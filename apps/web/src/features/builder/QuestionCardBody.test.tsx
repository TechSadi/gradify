// @vitest-environment jsdom
import type { QuestionDTO } from '@gradify/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { BLANK, MCQ, TRUE_FALSE } from '@/test/fixtures';
import { type QuestionChange, QuestionCardBody } from './QuestionCardBody';

function Harness({
  question: initial,
  onSelectCorrect,
  move,
  compact,
}: {
  question: QuestionDTO;
  onSelectCorrect?: (change: QuestionChange) => void;
  move?: { total: number; onMove: (by: -1 | 1) => void };
  compact?: boolean;
}) {
  const [question, setQuestion] = useState(initial);
  const [isEditing, setIsEditing] = useState(false);
  return (
    <QuestionCardBody
      question={question}
      number={2}
      warnings={question.stem.trim() === '' ? 'Add the question text.' : ''}
      isEditing={isEditing}
      onChange={(change) => setQuestion(change)}
      {...(onSelectCorrect ? { onSelectCorrect } : {})}
      {...(move ? { move } : {})}
      {...(compact ? { compact } : {})}
      header={<span>Header chips</span>}
      actions={
        <button type="button" onClick={() => setIsEditing((open) => !open)}>
          Toggle
        </button>
      }
      footer={<p>Footer slot</p>}
    />
  );
}

describe('QuestionCardBody', () => {
  it('shows the slots, the question and its answers without a store', async () => {
    const { container } = render(<Harness question={MCQ} />);
    expect(screen.getByText('Header chips')).toBeDefined();
    expect(screen.getByText('Footer slot')).toBeDefined();
    expect(screen.getByText('Which structure is LIFO?')).toBeDefined();
    const group = screen.getByRole('radiogroup', { name: 'Correct answer to question 2' });
    expect(group).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Stack' }).checked).toBe(true);
    await expectAccessible(container);
  });

  it('sends a picked answer to onSelectCorrect', async () => {
    const onSelectCorrect = vi.fn();
    render(<Harness question={MCQ} onSelectCorrect={onSelectCorrect} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Heap' }));
    expect(onSelectCorrect).toHaveBeenCalledOnce();
    const change = onSelectCorrect.mock.calls[0]?.[0] as QuestionChange;
    expect(change(MCQ)).toMatchObject({ correct: { optionId: 'o3' } });
  });

  it('changes the answer through onChange when there is no onSelectCorrect', async () => {
    render(<Harness question={TRUE_FALSE} />);
    await userEvent.click(screen.getByRole('radio', { name: 'False' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'False' }).checked).toBe(true);
  });

  it('shows accepted answers for fill in the blank', () => {
    render(<Harness question={BLANK} />);
    expect(screen.getByText('log n')).toBeDefined();
  });

  it('opens the editor, with the warnings under it, and no Move buttons without move', async () => {
    render(<Harness question={MCQ} />);
    await userEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    const stem = screen.getByRole('textbox', { name: 'Question text' });
    await userEvent.clear(stem);
    expect(screen.getByText('Add the question text.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
  });

  it('offers Move up and Move down with move', async () => {
    const onMove = vi.fn();
    render(<Harness question={MCQ} move={{ total: 3, onMove }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move down' }));
    expect(onMove).toHaveBeenCalledWith(1);
  });

  it('keeps the radio group in the compact look', () => {
    render(<Harness question={MCQ} compact />);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});
