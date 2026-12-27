// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { formatTime } from '@/lib/format';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { SubmissionsScreen } from './SubmissionsScreen';
import {
  AMINATA,
  ENDED,
  participantId,
  RUNNING,
  SESSION_ID,
  STUDENTS,
} from './submissionsFixtures';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  search: { value: '' },
  createSocket: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search.value),
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

const RESULTS_ROUTE = `GET /api/sessions/${SESSION_ID}/results`;
const STUDENTS_ROUTE = `GET /api/sessions/${SESSION_ID}/students`;
const PAGE = `/sessions/${SESSION_ID}/submissions`;

let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  mocks.search.value = '';
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const NOTE = 'Flags are signals, not proof.';

const answer = (results = ENDED, students = STUDENTS) =>
  stubApi({
    [RESULTS_ROUTE]: () => jsonResponse(200, results),
    [STUDENTS_ROUTE]: () => jsonResponse(200, students),
  });

const rowOf = (name: string) => {
  const row = screen.getByRole('button', { name }).closest('[role="row"]');
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}`);
  return row;
};

const bodyRows = () => screen.getAllByRole('row').slice(1);
const namesShown = () =>
  bodyRows().map(
    (row) => within(row).getByText(/./, { selector: 'button > span.truncate' }).textContent,
  );

describe('SubmissionsScreen', () => {
  it('shows the header, the filters and one row per student, as in the mockup', async () => {
    answer();
    const { container } = renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Student submissions' })).toBeDefined();
    await screen.findByText('Aminata Diallo');
    const aminata = rowOf('Aminata Diallo');
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumb.textContent).toBe('Analytics / Data Structures, Quiz 3');
    expect(
      within(breadcrumb)
        .getByRole('link', { name: 'Data Structures, Quiz 3' })
        .getAttribute('href'),
    ).toBe(`/sessions/${SESSION_ID}/results`);
    expect(within(breadcrumb).getByRole('link', { name: 'Analytics' }).getAttribute('href')).toBe(
      '/analytics',
    );
    // Both exports download (features/exports).
    expect(screen.getByRole('button', { name: 'Export PDF' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Export Excel' })).toHaveProperty('disabled', false);

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All students (12)',
      'Flagged (3)',
      'No flags',
    ]);
    expect(screen.getByRole('searchbox', { name: 'Search students' })).toBeDefined();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Student',
      'Score',
      'Monitoring',
      'Details',
    ]);

    expect(within(aminata).getByText('AD')).toBeDefined();
    expect(within(aminata).getByText('13 / 15')).toBeDefined();
    expect(within(aminata).getByText('2 flags')).toBeDefined();
    expect(within(aminata).getByText(/View details/).textContent).toBe('View details ›');
    expect(within(rowOf('Mariama Faye')).getByText('1 flag')).toBeDefined();
    expect(within(rowOf('Fatou Sow')).getByText('None')).toBeDefined();
    expect(within(rowOf('Modou Fall')).getByText('—')).toBeDefined();
    expect(bodyRows()).toHaveLength(12);
    expect(
      screen.getByText('Showing 12 of 12 students · click a student to see details'),
    ).toBeDefined();

    expect(screen.getByText(NOTE)).toBeDefined();

    // An ended session: no row menu, no socket.
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(mocks.createSocket).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('filters to the flagged students and to the others, with the footer counting', async () => {
    const user = userEvent.setup();
    answer();
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByText('Aminata Diallo');

    await user.click(screen.getByRole('tab', { name: 'Flagged (3)' }));
    expect(namesShown()).toEqual(['Aminata Diallo', 'Mariama Faye', 'Ibrahima Ndiaye']);
    expect(
      screen.getByText('Showing 3 of 12 students · click a student to see details'),
    ).toBeDefined();

    await user.click(screen.getByRole('tab', { name: 'No flags' }));
    expect(namesShown()).toHaveLength(9);
    expect(namesShown()).not.toContain('Aminata Diallo');
    expect(
      screen.getByText('Showing 9 of 12 students · click a student to see details'),
    ).toBeDefined();
  });

  it('counts another device as a flag, but not a browser without full screen', async () => {
    const user = userEvent.setup();
    const changes: Record<string, Partial<(typeof STUDENTS)['students'][number]>> = {
      // Only another device: the API counts it in flagCount.
      'Fatou Sow': { flagCount: 1 },
      'Moussa Diop': { noFullscreen: true },
      'Aminata Diallo': { noFullscreen: true },
    };
    answer(ENDED, {
      students: STUDENTS.students.map((student) => ({ ...student, ...changes[student.name] })),
    });
    const { container } = renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByText('Fatou Sow');

    expect(within(rowOf('Fatou Sow')).getByText('1 flag')).toBeDefined();
    const grey = within(rowOf('Moussa Diop')).getByText('No full screen');
    expect(grey.className).toContain('bg-neutral-soft');
    expect(grey.querySelector('svg')).toBeNull();
    // A flag goes first.
    expect(within(rowOf('Aminata Diallo')).getByText('2 flags')).toBeDefined();
    expect(within(rowOf('Aminata Diallo')).queryByText('No full screen')).toBeNull();
    await expectAccessible(container);

    await user.click(screen.getByRole('tab', { name: 'Flagged (4)' }));
    expect(namesShown()).toEqual([
      'Fatou Sow',
      'Aminata Diallo',
      'Mariama Faye',
      'Ibrahima Ndiaye',
    ]);
    await user.click(screen.getByRole('tab', { name: 'No flags' }));
    expect(namesShown()).toContain('Moussa Diop');
    expect(namesShown()).not.toContain('Fatou Sow');
  });

  it('searches by name, ignoring case, inside the filter', async () => {
    const user = userEvent.setup();
    answer();
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByText('Aminata Diallo');

    await user.type(screen.getByRole('searchbox', { name: 'Search students' }), 'DI');
    expect(namesShown()).toEqual(['Moussa Diop', 'Aminata Diallo', 'Ibrahima Ndiaye']);
    expect(
      screen.getByText('Showing 3 of 12 students · click a student to see details'),
    ).toBeDefined();

    await user.click(screen.getByRole('tab', { name: 'Flagged (3)' }));
    expect(namesShown()).toEqual(['Aminata Diallo', 'Ibrahima Ndiaye']);

    await user.type(screen.getByRole('searchbox', { name: 'Search students' }), 'zz');
    expect(bodyRows()).toHaveLength(0);
    expect(screen.getByText('No students match these filters.')).toBeDefined();
    expect(
      screen.getByText('Showing 0 of 12 students · click a student to see details'),
    ).toBeDefined();
  });

  it('opens a student’s details by putting them in the address, keeping other params', async () => {
    const user = userEvent.setup();
    mocks.search.value = 'from=results';
    answer();
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);

    await user.click(await screen.findByRole('button', { name: 'Aminata Diallo' }));
    expect(mocks.replace).toHaveBeenCalledWith(`${PAGE}?from=results&student=${participantId(1)}`, {
      scroll: false,
    });
  });

  it('marks the open student’s row', async () => {
    mocks.search.value = `student=${participantId(1)}`;
    stubApi({
      [RESULTS_ROUTE]: () => jsonResponse(200, ENDED),
      [STUDENTS_ROUTE]: () => jsonResponse(200, STUDENTS),
      [`GET /api/sessions/${SESSION_ID}/participants/${participantId(1)}`]: () =>
        jsonResponse(200, AMINATA),
    });
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByRole('dialog', { name: 'Student details' });
    // The dialog hides the page from screen readers, so look the row up by its text.
    const row = (await screen.findByText('Aminata Diallo', { selector: 'button span' })).closest(
      '[data-selected]',
    );
    expect(row?.getAttribute('data-selected')).toBe('true');
  });

  it('offers the row menu while the session runs, to students who haven’t submitted', async () => {
    answer(RUNNING);
    const { container } = renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByText('Aminata Diallo');

    expect(screen.getByRole('button', { name: 'Actions for Seynabou Kane' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Actions for Modou Fall' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Actions for Aminata Diallo' })).toBeNull();
    expect(screen.getAllByRole('columnheader').at(-1)?.textContent).toBe('Actions');
    await expectAccessible(container);
  });

  it('lets a student continue on another device and says until when', async () => {
    const user = userEvent.setup();
    const until = new Date(2026, 11, 2, 14, 42).getTime();
    fake.app.emitWithAck.mockResolvedValue({ ok: true, data: { until } } as never);
    answer(RUNNING);
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);

    await user.click(await screen.findByRole('button', { name: 'Actions for Seynabou Kane' }));
    await user.click(screen.getByRole('menuitem', { name: 'Let them continue on another device' }));

    await waitFor(() =>
      expect(mocks.toast.success).toHaveBeenCalledWith(
        `Seynabou Kane can continue on another device until ${formatTime(until)}.`,
      ),
    );
    expect(fake.app.emitWithAck).toHaveBeenCalledWith('participant:allow-rejoin', {
      sessionId: SESSION_ID,
      participantId: participantId(11),
    });
  });

  it('shows the refusal as an error toast', async () => {
    const user = userEvent.setup();
    answer(RUNNING);
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await screen.findByText('Aminata Diallo');
    fake.app.emitWithAck.mockResolvedValue({
      ok: false,
      error: { code: 'INVALID_TRANSITION', message: 'This student has already submitted.' },
    } as never);

    await user.click(screen.getByRole('button', { name: 'Actions for Modou Fall' }));
    await user.click(screen.getByRole('menuitem', { name: 'Let them continue on another device' }));

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('This student has already submitted.'),
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('closes its sockets when it leaves', async () => {
    const user = userEvent.setup();
    answer(RUNNING);
    const { unmount } = renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Actions for Modou Fall' }));
    await user.click(screen.getByRole('menuitem', { name: 'Let them continue on another device' }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());

    unmount();
    // The live updates' socket and the row menu's.
    expect(fake.close).toHaveBeenCalled();
  });

  it('says when nobody has joined yet', async () => {
    stubApi({
      [RESULTS_ROUTE]: () => jsonResponse(200, ENDED),
      [STUDENTS_ROUTE]: () => jsonResponse(200, { students: [] }),
    });
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);
    expect(await screen.findByRole('heading', { name: 'No students yet' })).toBeDefined();
    expect(screen.getByText('Students appear here as they join.')).toBeDefined();
  });

  it('says so when the students can’t be loaded, and tries again', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubApi({
      [RESULTS_ROUTE]: () => jsonResponse(200, ENDED),
      [STUDENTS_ROUTE]: () =>
        fail
          ? errorResponse(500, 'INTERNAL', 'Something went wrong.')
          : jsonResponse(200, STUDENTS),
    });
    renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);

    expect(
      await screen.findByRole('heading', { name: 'We couldn’t load the students' }),
    ).toBeDefined();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Aminata Diallo')).toBeDefined();
  });

  it('says the session isn’t there for another teacher’s or a made-up id', async () => {
    stubApi({
      [RESULTS_ROUTE]: () => errorResponse(404, 'NOT_FOUND'),
      [STUDENTS_ROUTE]: () => errorResponse(404, 'NOT_FOUND'),
    });
    const { container } = renderWithQuery(<SubmissionsScreen sessionId={SESSION_ID} />);

    expect(await screen.findByRole('heading', { name: 'We couldn’t find that.' })).toBeDefined();
    expect(
      screen.getByText('This session doesn’t exist, or it belongs to another teacher.'),
    ).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
    await expectAccessible(container);
  });
});
