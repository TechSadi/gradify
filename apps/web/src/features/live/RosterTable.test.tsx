// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

  describe('monitoring cell', () => {
    const cellOf = (changes: Parameters<typeof rosterRow>[1]) => {
      render(<RosterTable title={TITLE} rows={[rosterRow(1, changes)]} />);
      return within(bodyRows()[0] as HTMLElement)
        .getAllByRole('cell')
        .at(-1) as HTMLElement;
    };

    it.each([
      ['tab_hidden', 'Left the tab'],
      ['window_blur', 'Left the window'],
      ['fullscreen_exit', 'Exited full screen'],
      ['multiple_devices', 'Another device'],
    ] as const)('shows %s as a flag: “%s”', (type, label) => {
      const cell = cellOf({ flagCount: 1, lastFlag: { type, at: 0 } });
      expect(cell.textContent).toBe(label);
      expect(cell.querySelector('.bg-warning-soft svg')).not.toBeNull();
    });

    it('shows a browser without full screen in grey, without a flag', () => {
      const cell = cellOf({ noFullscreen: true });
      expect(cell.textContent).toBe('No full screen');
      expect(cell.querySelector('.bg-neutral-soft')).not.toBeNull();
      expect(cell.querySelector('svg')).toBeNull();
    });

    it('puts a flag before the missing full screen', () => {
      const cell = cellOf({
        noFullscreen: true,
        flagCount: 1,
        lastFlag: { type: 'multiple_devices', at: 0 },
      });
      expect(cell.textContent).toBe('Another device');
    });

    it('says None without either', () => {
      expect(cellOf({}).textContent).toBe('None');
    });
  });

  it('makes room for the badge and the name on phones once the exam has started', () => {
    const rows = [rosterRow(1, { name: 'Aminata K.', noFullscreen: true })];
    const avatarHidden = () => screen.getByText('AK').closest('.max-md\\:hidden') !== null;
    const { rerender } = render(<RosterTable title={TITLE} rows={rows} />);
    expect(avatarHidden()).toBe(false);
    rerender(<RosterTable title={TITLE} rows={rows} hasStarted />);
    expect(avatarHidden()).toBe(true);
    const badge = screen.getByText('No full screen').closest('.bg-neutral-soft');
    expect(badge?.className).toContain('max-md:whitespace-normal');
  });

  describe('note: flags are signals', () => {
    const NOTE = 'Flags are signals, not proof.';

    it('is under the table once the exam has started', async () => {
      const { container } = render(<RosterTable title={TITLE} rows={[rosterRow(1)]} hasStarted />);
      expect(screen.getByText(NOTE)).toBeTruthy();
      await expectAccessible(container);
    });

    it('is left out before that, and without students', () => {
      const { rerender } = render(<RosterTable title={TITLE} rows={[rosterRow(1)]} />);
      expect(screen.queryByText(NOTE)).toBeNull();
      rerender(<RosterTable title={TITLE} rows={[]} hasStarted />);
      expect(screen.queryByText(NOTE)).toBeNull();
    });
  });

  it('says no one has joined yet, without a table', async () => {
    const { container } = render(<RosterTable title={TITLE} rows={[]} />);
    expect(screen.getByText('No students have joined yet.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    await expectAccessible(container);
  });

  it('says no one joined once the session has ended', () => {
    render(<RosterTable title={TITLE} rows={[]} hasEnded />);
    expect(screen.getByText('No students joined this session.')).toBeTruthy();
    expect(screen.queryByText('No students have joined yet.')).toBeNull();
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

  it('shows the submit time in the Joined column once a student has submitted', () => {
    const joinedAt = new Date(2026, 11, 12, 13, 52).getTime();
    const submittedAt = new Date(2026, 11, 12, 14, 7).getTime();
    render(
      <RosterTable
        title={TITLE}
        rows={[
          rosterRow(1, { joinedAt, status: 'submitted', answered: 15, submittedAt }),
          rosterRow(2, { joinedAt, status: 'answering', answered: 3 }),
        ]}
      />,
    );
    const joinedCell = (row: number) =>
      within(bodyRows()[row] as HTMLElement).getAllByRole('cell')[2]?.textContent;
    expect(joinedCell(0)).toBe('Submitted 14:07');
    expect(joinedCell(1)).toBe('13:52');
  });

  describe('row menu: Let them continue on another device', () => {
    const rows = [
      rosterRow(1, { name: 'Aminata K.', status: 'waiting' }),
      rosterRow(2, { name: 'Moussa D.', status: 'answering', answered: 6 }),
      rosterRow(3, { name: 'Fatou S.', status: 'disconnected', answered: 2 }),
      rosterRow(4, {
        name: 'Ibrahima N.',
        status: 'submitted',
        answered: 15,
        submittedAt: Date.now(),
      }),
    ];
    const menuButton = (name: string) =>
      screen.queryByRole('button', { name: `Actions for ${name}` });

    it('has a menu for every student who hasn’t submitted, under an Actions column', async () => {
      const { container } = render(
        <RosterTable title={TITLE} rows={rows} onAllowRejoin={vi.fn()} />,
      );
      const headers = screen.getAllByRole('columnheader');
      expect(headers).toHaveLength(7);
      expect(headers.at(-1)?.textContent).toBe('Actions');
      expect(headers.at(-1)?.querySelector('.sr-only')).not.toBeNull();
      for (const name of ['Aminata K.', 'Moussa D.', 'Fatou S.']) {
        expect(menuButton(name)).not.toBeNull();
      }
      expect(menuButton('Ibrahima N.')).toBeNull();
      // Every row keeps the same number of cells.
      for (const row of bodyRows()) {
        expect(within(row).getAllByRole('cell')).toHaveLength(7);
      }
      await expectAccessible(container);
    });

    it('has no menu and no Actions column without a handler (the session has ended)', () => {
      render(<RosterTable title={TITLE} rows={rows} />);
      expect(screen.getAllByRole('columnheader')).toHaveLength(6);
      expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    });

    it('keeps the menu button on phones, at least 44 px', () => {
      render(<RosterTable title={TITLE} rows={rows} onAllowRejoin={vi.fn()} />);
      const header = screen.getAllByRole('columnheader').at(-1) as HTMLElement;
      const cell = within(bodyRows()[0] as HTMLElement)
        .getAllByRole('cell')
        .at(-1) as HTMLElement;
      expect(header.className.split(' ')).not.toContain('max-md:hidden');
      expect(cell.className.split(' ')).not.toContain('max-md:hidden');
      const classes = (menuButton('Aminata K.') as HTMLElement).className.split(' ');
      expect(classes).toContain('size-11');
      expect(classes).toContain('md:size-11');
    });

    it('calls back with the student’s id when the item is chosen', async () => {
      const onAllowRejoin = vi.fn();
      const ue = userEvent.setup();
      render(<RosterTable title={TITLE} rows={rows} onAllowRejoin={onAllowRejoin} />);
      await ue.click(menuButton('Moussa D.') as HTMLElement);
      await ue.click(
        await screen.findByRole('menuitem', { name: 'Let them continue on another device' }),
      );
      expect(onAllowRejoin).toHaveBeenCalledExactlyOnceWith(rows[1]?.participantId);
    });
  });

  it('cuts long names with an ellipsis instead of widening the table', () => {
    render(<RosterTable title={TITLE} rows={[rosterRow(1, { name: 'A'.repeat(80) })]} />);
    expect(screen.getByText('A'.repeat(80)).className).toContain('truncate');
  });
});
