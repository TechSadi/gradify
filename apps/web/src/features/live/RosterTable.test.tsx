// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { rosterRow } from './liveFixtures';
import { RosterTable } from './RosterTable';

const TITLE = 'Joined so far';
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('RosterTable', () => {
  it('has the mockup’s heading and columns', async () => {
    const { container } = render(<RosterTable title={TITLE} rows={[rosterRow(1)]} />);
    expect(screen.getByRole('heading', { level: 2, name: TITLE })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      '#',
      'Student',
      'Joined',
      'Status',
      'Progress',
      'Monitoring',
    ]);
    await expectAccessible(container);
  });

  it('shows a lobby student: number, initials, name, join time, Waiting, no progress, no flags', () => {
    const joinedAt = new Date(2026, 11, 12, 13, 52).getTime();
    render(<RosterTable title={TITLE} rows={[rosterRow(1, { name: 'Aminata Kane', joinedAt })]} />);
    const cells = within(bodyRows()[0] as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['1', 'AKAminata Kane', '13:52', 'Waiting', '—', 'None']);
  });

  it('labels every status, Disconnected included', () => {
    render(
      <RosterTable
        title={TITLE}
        rows={[
          rosterRow(1, { status: 'waiting' }),
          rosterRow(2, { status: 'disconnected' }),
          rosterRow(3, { status: 'answering', answered: 6 }),
          rosterRow(4, { status: 'submitted', answered: 15 }),
        ]}
      />,
    );
    for (const label of ['Waiting', 'Disconnected', 'Answering', 'Submitted']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText('6/15')).toBeTruthy();
    expect(screen.getByText('15/15')).toBeTruthy();
  });

  it('shows the last monitoring flag in a pill', () => {
    render(
      <RosterTable
        title={TITLE}
        rows={[rosterRow(1, { flagCount: 1, lastFlag: { type: 'tab_hidden', at: 0 } })]}
      />,
    );
    expect(screen.getByText('Left the tab')).toBeTruthy();
  });

  it('says no one has joined yet, without a table', async () => {
    const { container } = render(<RosterTable title={TITLE} rows={[]} />);
    expect(screen.getByText('No students have joined yet.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    await expectAccessible(container);
  });

  it('shows 11 rows, then all of them after Show all', async () => {
    const rows = Array.from({ length: 38 }, (_, index) => rosterRow(index + 1));
    render(<RosterTable title={TITLE} rows={rows} />);
    expect(bodyRows()).toHaveLength(11);
    expect(screen.getByText('Showing 11 of 38 students')).toBeTruthy();

    const showAll = screen.getByRole('button', { name: 'Show all' });
    expect(showAll.getAttribute('aria-expanded')).toBe('false');
    expect(showAll.className).toContain('min-h-11');
    await userEvent.click(showAll);
    expect(bodyRows()).toHaveLength(38);
    expect(screen.getByText('Showing 38 of 38 students')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(bodyRows()).toHaveLength(11);
  });

  it('has no footer for 11 rows or fewer', () => {
    render(
      <RosterTable
        title={TITLE}
        rows={Array.from({ length: 11 }, (_, index) => rosterRow(index + 1))}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
    expect(screen.queryByText(/^Showing/)).toBeNull();
  });

  it('keeps only name, status and monitoring on phones', () => {
    render(<RosterTable title={TITLE} rows={[rosterRow(1)]} />);
    const headers = screen.getAllByRole('columnheader');
    const cells = within(bodyRows()[0] as HTMLElement).getAllByRole('cell');
    const phoneHidden = (cell: HTMLElement) => cell.className.split(' ').includes('max-md:hidden');
    // # · Student · Joined · Status · Progress · Monitoring
    const expected = [true, false, true, false, true, false];
    expect(headers.map(phoneHidden)).toEqual(expected);
    expect(cells.map(phoneHidden)).toEqual(expected);
  });

  it('cuts long names with an ellipsis instead of widening the table', () => {
    render(<RosterTable title={TITLE} rows={[rosterRow(1, { name: 'A'.repeat(80) })]} />);
    expect(screen.getByText('A'.repeat(80)).className).toContain('truncate');
  });
});
