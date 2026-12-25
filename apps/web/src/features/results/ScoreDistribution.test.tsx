// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { CLOSED } from './resultsFixtures';
import { ScoreDistribution } from './ScoreDistribution';

const RANGES = [
  '0–9',
  '10–19',
  '20–29',
  '30–39',
  '40–49',
  '50–59',
  '60–69',
  '70–79',
  '80–89',
  '90–100',
];

const renderChart = () => render(<ScoreDistribution distribution={CLOSED.distribution} />);

describe('ScoreDistribution', () => {
  it('has a heading, ten bars with a label each, the bin labels and the caption', async () => {
    const { container } = renderChart();

    expect(screen.getByRole('heading', { level: 2, name: 'Score distribution' })).toBeDefined();
    const bars = screen.getAllByRole('button');
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(
      RANGES.map((range, i) => `${CLOSED.distribution[i]} students scored ${range} percent`),
    );
    for (const range of RANGES) {
      expect(container.querySelector(`[data-bin-label="${range}"]`)?.textContent).toContain(range);
    }
    expect(screen.getByText('Score (%) · number of students')).toBeDefined();
    await expectAccessible(container);
  });

  it('draws each bar against the tallest one', () => {
    const { container } = renderChart();
    const heights = [...container.querySelectorAll<HTMLElement>('[data-bar]')].map(
      (bar) => bar.style.height,
    );
    expect(heights[7]).toBe('100%');
    expect(heights[0]).toBe('0%');
    expect(heights[6]).toBe('90%');
  });

  it('tells the bar’s numbers on hover, and goes back when the pointer leaves', () => {
    renderChart();
    expect(screen.getByText('Hover a bar for details')).toBeDefined();

    fireEvent.mouseEnter(screen.getByRole('button', { name: /scored 60–69 percent/ }));
    expect(screen.getByText('9 students scored 60–69%')).toBeDefined();

    fireEvent.mouseLeave(screen.getByRole('button', { name: /scored 60–69 percent/ }));
    expect(screen.getByText('Hover a bar for details')).toBeDefined();
  });

  it('tells the bar’s numbers on keyboard focus too', () => {
    renderChart();
    const bar = screen.getByRole('button', { name: /scored 90–100 percent/ });

    fireEvent.focus(bar);
    expect(screen.getByText('4 students scored 90–100%')).toBeDefined();

    fireEvent.blur(bar);
    expect(screen.getByText('Hover a bar for details')).toBeDefined();
  });

  it('has a table with the same numbers for screen readers', () => {
    renderChart();
    const table = screen.getByRole('table', { name: 'Score distribution' });
    const rows = within(table).getAllByRole('row');
    expect(
      within(rows[0]!)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Score (%)', 'Number of students']);
    expect(rows.slice(1).map((row) => row.textContent)).toEqual(
      RANGES.map((range, i) => `${range}${CLOSED.distribution[i]}`),
    );
  });
});
