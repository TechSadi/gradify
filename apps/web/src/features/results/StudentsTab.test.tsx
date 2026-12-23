// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { SESSION_ID, STUDENTS } from './resultsFixtures';
import { StudentsTab } from './StudentsTab';

const ROUTE = `GET /api/sessions/${SESSION_ID}/students`;

afterEach(() => {
  vi.unstubAllGlobals();
});

const rowsOf = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const cellsOf = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('StudentsTab', () => {
  it('lists every student by rank with score, time, how it ended and monitoring', async () => {
    stubApi({ [ROUTE]: () => jsonResponse(200, STUDENTS) });
    const { container } = renderWithQuery(<StudentsTab sessionId={SESSION_ID} />);

    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Rank', 'Student', 'Score', 'Time', 'Submitted', 'Proctoring']);
    expect(rowsOf().map(cellsOf)).toEqual([
      ['1', 'Aminata K.', '14 / 15', '11:02', 'By student', 'No events'],
      ['2', 'Moussa D.', '13 / 15', '12:40', 'By student', 'No events'],
      ['3', 'Fatou S.', '12 / 15', '15:00', 'Auto at time limit', 'No events'],
      ['4', 'Awa B.', '11 / 15', '13:28', 'By student', '1 event'],
      ['4', 'Mariama F.', '11 / 15', '11:41', 'By student', 'No events'],
      ['6', 'Ibrahima N.', '9 / 15', '9:15', 'By student', '3 events'],
      ['7', 'Cheikh T.', '7 / 15', '15:00', 'Auto at time limit', 'No events'],
      ['—', 'Ousmane L.', '—', '—', 'In progress', 'No events'],
      ['—', 'Khady M.', '—', '—', 'Not started', 'No events'],
    ]);
    expect(table.className).toContain('min-w-[760px]');
    await expectAccessible(container);
  });

  it.each([
    ['teacher_ended', 'Ended by teacher'],
    ['window_closed', 'Window closed'],
    ['violations', 'Auto at event limit'],
  ] as const)('says how an attempt ended: %s', async (submitReason, label) => {
    const [first] = STUDENTS.students;
    stubApi({
      [ROUTE]: () => jsonResponse(200, { students: [{ ...first, submitReason, score: 7.5 }] }),
    });
    renderWithQuery(<StudentsTab sessionId={SESSION_ID} />);
    expect(await screen.findByText(label)).toBeDefined();
    expect(screen.getByText('7.5 / 15')).toBeDefined();
  });

  it('says nobody has joined yet', async () => {
    stubApi({ [ROUTE]: () => jsonResponse(200, { students: [] }) });
    renderWithQuery(<StudentsTab sessionId={SESSION_ID} />);
    expect(await screen.findByRole('heading', { name: 'No students yet' })).toBeDefined();
    expect(screen.getByText('Students appear here as they join.')).toBeDefined();
  });

  it('offers to try again when the list could not be loaded', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubApi({
      [ROUTE]: () =>
        fail
          ? errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.')
          : jsonResponse(200, STUDENTS),
    });
    renderWithQuery(<StudentsTab sessionId={SESSION_ID} />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('We couldn’t load the students')).toBeDefined();
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Aminata K.')).toBeDefined();
  });
});
