// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { QuestionsTab } from './QuestionsTab';
import { CLOSED } from './resultsFixtures';

const rowsOf = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const cellsOf = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('QuestionsTab', () => {
  it('lists every question, hardest first, with the mockup’s columns and two more', async () => {
    const { container } = render(<QuestionsTab questions={CLOSED.questions} />);

    expect(
      within(screen.getByRole('table'))
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual([
      'Question',
      'Type',
      'Correct',
      'Discrimination',
      'Avg time',
      'Most common wrong answer',
    ]);
    expect(rowsOf().map(cellsOf)).toEqual([
      ['Q9 Height of a complete binary tree', 'Fill in the blank', '34%', '0.64', '1:35', '"n/2"'],
      [
        'Q4 BST traversal in ascending order',
        'Multiple choice',
        '48%',
        '0.55',
        '1:02',
        'Pre-order',
      ],
      ['Q12 Hash table average lookup time', 'Multiple choice', '57%', '0.36', '0:48', 'O(log n)'],
      ['Q7 A heap is always a BST', 'True / False', '63%', '−0.09', '0:25', 'True'],
      ['Q2 BST left child rule', 'True / False', '90%', '0.18', '0:14', 'False'],
      ['Q1 LIFO data structure', 'Multiple choice', '95%', '0.09', '0:21', 'Queue'],
    ]);
    expect(screen.queryByText(/Discrimination shows/)).toBeNull();
    await expectAccessible(container);
  });

  it('fills each bar to the share correct', () => {
    const { container } = render(<QuestionsTab questions={CLOSED.questions} />);
    const fills = [...container.querySelectorAll<HTMLElement>('[data-fill]')];
    expect(fills.map((fill) => fill.style.width)).toEqual([
      '34%',
      '48%',
      '57%',
      '63%',
      '90%',
      '95%',
    ]);
  });

  it('shows dashes for what nobody has yet, and says when discrimination appears', () => {
    const questions = CLOSED.questions.map((q) => ({
      ...q,
      discrimination: null,
      averageTimeSec: q.position === 1 ? null : q.averageTimeSec,
      commonWrongAnswer: q.position === 9 ? null : q.commonWrongAnswer,
    }));
    render(<QuestionsTab questions={questions} />);

    const rows = rowsOf().map(cellsOf);
    expect(rows[0]).toEqual([
      'Q9 Height of a complete binary tree',
      'Fill in the blank',
      '34%',
      '—',
      '1:35',
      '—',
    ]);
    expect(rows[5]?.slice(3, 5)).toEqual(['—', '—']);
    expect(screen.getByText('Discrimination shows once 10 students have submitted.')).toBeDefined();
  });

  it('keeps its columns on phones, scrolling inside its own box', () => {
    render(<QuestionsTab questions={CLOSED.questions} />);
    expect(screen.getByRole('region', { name: 'Questions' }).className).toContain(
      'overflow-x-auto',
    );
    expect(screen.getByRole('table').className).toContain('min-w-[760px]');
  });
});
