// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { HardestQuestions } from './HardestQuestions';
import { CLOSED } from './resultsFixtures';

describe('HardestQuestions', () => {
  it('lists the four hardest questions, lowest share first, with the share', async () => {
    const { container } = render(<HardestQuestions questions={CLOSED.questions} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Hardest questions' })).toBeDefined();
    expect(screen.getByText('Share of students who answered correctly')).toBeDefined();
    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Q9 Height of a complete binary tree34%',
      'Q4 BST traversal in ascending order48%',
      'Q12 Hash table average lookup time57%',
      'Q7 A heap is always a BST63%',
    ]);
    await expectAccessible(container);
  });

  it('fills each bar to the share correct', () => {
    const { container } = render(<HardestQuestions questions={CLOSED.questions} />);
    const fills = [...container.querySelectorAll<HTMLElement>('[data-fill]')];
    expect(fills.map((fill) => fill.style.width)).toEqual(['34%', '48%', '57%', '63%']);
  });

  it('cuts a long title instead of letting it overflow', () => {
    render(<HardestQuestions questions={CLOSED.questions} />);
    const title = screen.getByText('Height of a complete binary tree').parentElement;
    expect(title?.className).toContain('truncate');
  });

  it('leaves out questions nobody has answered yet', () => {
    const questions = CLOSED.questions.map((q) =>
      q.position === 9 ? { ...q, percentCorrect: null } : q,
    );
    render(<HardestQuestions questions={questions} />);
    expect(screen.queryByText('Height of a complete binary tree')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
  });
});
