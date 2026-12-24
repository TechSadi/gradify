// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ResultsView } from './ResultsView';
import {
  CLOSED,
  ONE_SESSION,
  RUNNING_EMPTY,
  SESSION_ID,
  STUDENTS,
  TRENDS,
} from './resultsFixtures';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

const ROUTE = `GET /api/sessions/${SESSION_ID}/results`;
const STUDENTS_ROUTE = `GET /api/sessions/${SESSION_ID}/students`;
const TRENDS_ROUTE = `GET /api/sessions/${SESSION_ID}/trends`;
/** The other two queries of the page, answered as for the mockup's session. */
const OTHERS = {
  [STUDENTS_ROUTE]: () => jsonResponse(200, STUDENTS),
  [TRENDS_ROUTE]: () => jsonResponse(200, TRENDS),
};

beforeEach(() => {
  mocks.createSocket.mockReturnValue(fakeTeacherSocket().app);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const statValue = (label: string) =>
  screen.getByText(label, { selector: 'p' }).nextElementSibling?.textContent;

describe('ResultsView', () => {
  it('shows a closed session’s title, stats, chart and hardest questions', async () => {
    stubApi({ ...OTHERS, [ROUTE]: () => jsonResponse(200, CLOSED) });
    const { container } = renderWithQuery(<ResultsView sessionId={SESSION_ID} />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Data Structures — Quiz 2' }),
    ).toBeDefined();
    expect(
      screen.getByText(/^Live classroom · closed 2 Dec, \d\d:\d\d · version 3$/),
    ).toBeDefined();
    expect(statValue('Submitted')).toBe('41 / 43');
    expect(statValue('Average')).toBe('71%');
    expect(statValue('Median')).toBe('73%');
    expect(statValue('Highest')).toBe('100%');
    expect(statValue('Average time')).toBe('11:48');
    expect(screen.getByRole('heading', { level: 2, name: 'Score distribution' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: 'Hardest questions' })).toBeDefined();
    expect(await screen.findByRole('heading', { level: 2, name: 'Across sessions' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to overview' })).toBeDefined();
    // PDF arrives in step 5.5; Excel downloads (features/exports). No socket when closed.
    expect(screen.getByRole('button', { name: 'Export PDF' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Export Excel' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('link', { name: 'Student submissions' })).toBeDefined();
    expect(screen.queryByText('Live')).toBeNull();
    expect(mocks.createSocket).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('says nobody has submitted yet, with dashes for the stats and a Live badge', async () => {
    stubApi({
      ...OTHERS,
      [TRENDS_ROUTE]: () => jsonResponse(200, ONE_SESSION),
      [ROUTE]: () => jsonResponse(200, RUNNING_EMPTY),
    });
    const { container } = renderWithQuery(<ResultsView sessionId={SESSION_ID} />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'No submissions yet' }),
    ).toBeDefined();
    expect(screen.getByText('Live classroom · version 3')).toBeDefined();
    expect(screen.getByText('Live')).toBeDefined();
    expect(statValue('Submitted')).toBe('0 / 12');
    for (const label of ['Average', 'Median', 'Highest', 'Average time']) {
      expect(statValue(label)).toBe('—');
    }
    expect(screen.queryByRole('heading', { name: 'Score distribution' })).toBeNull();
    expect(mocks.createSocket).toHaveBeenCalledWith({ kind: 'teacher' });
    await expectAccessible(container);
  });

  it('says nobody has submitted yet on the Questions tab, and lists who joined', async () => {
    const user = userEvent.setup();
    stubApi({
      ...OTHERS,
      [TRENDS_ROUTE]: () => jsonResponse(200, ONE_SESSION),
      [ROUTE]: () => jsonResponse(200, RUNNING_EMPTY),
    });
    renderWithQuery(<ResultsView sessionId={SESSION_ID} />);
    await screen.findByRole('heading', { level: 2, name: 'No submissions yet' });

    await user.click(screen.getByRole('tab', { name: 'Questions' }));
    const questions = screen.getByRole('tabpanel', { name: 'Questions' });
    expect(within(questions).getByRole('heading', { name: 'No submissions yet' })).toBeDefined();
    expect(within(questions).queryByRole('table')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Students' }));
    expect(await screen.findByText('Ousmane L.')).toBeDefined();
  });

  it('switches tabs with the mouse and the keyboard, keeping the stats', async () => {
    const user = userEvent.setup();
    stubApi({ ...OTHERS, [ROUTE]: () => jsonResponse(200, CLOSED) });
    renderWithQuery(<ResultsView sessionId={SESSION_ID} />);
    await screen.findByRole('heading', { level: 1, name: 'Data Structures — Quiz 2' });

    const tabs = within(screen.getByRole('tablist', { name: 'Results sections' }));
    expect(tabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Questions',
      'Students',
    ]);
    expect(tabs.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');

    await user.click(tabs.getByRole('tab', { name: 'Questions' }));
    const questions = screen.getByRole('tabpanel', { name: 'Questions' });
    expect(within(questions).getByRole('region', { name: 'Questions' })).toBeDefined();
    expect(within(questions).getAllByRole('row')).toHaveLength(7);
    expect(screen.queryByText("This screen isn't built yet")).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Score distribution' })).toBeNull();
    expect(statValue('Submitted')).toBe('41 / 43');

    await user.keyboard('{ArrowRight}');
    expect(tabs.getByRole('tab', { name: 'Students' }).getAttribute('aria-selected')).toBe('true');
    const students = screen.getByRole('tabpanel', { name: 'Students' });
    expect(await within(students).findByText('Aminata K.')).toBeDefined();
    expect(within(students).getAllByRole('row')).toHaveLength(10);
    expect(screen.queryByText("This screen isn't built yet")).toBeNull();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('heading', { level: 2, name: 'Score distribution' })).toBeDefined();
  });

  it('links to the student submissions from the header', async () => {
    stubApi({ ...OTHERS, [ROUTE]: () => jsonResponse(200, CLOSED) });
    renderWithQuery(<ResultsView sessionId={SESSION_ID} />);

    const link = await screen.findByRole('link', { name: 'Student submissions' });
    expect(link.getAttribute('href')).toBe(`/sessions/${SESSION_ID}/submissions`);
    expect(link.closest('header')).not.toBeNull();
  });

  it.each([
    [404, 'NOT_FOUND'],
    [400, 'VALIDATION_ERROR'],
  ])('says the session was not found on %s', async (status, code) => {
    stubApi({ ...OTHERS, [ROUTE]: () => errorResponse(status, code) });
    renderWithQuery(<ResultsView sessionId={SESSION_ID} />);

    expect(await screen.findByRole('heading', { name: 'We couldn’t find that.' })).toBeDefined();
    expect(
      screen.getByText('This session doesn’t exist, or it belongs to another teacher.'),
    ).toBeDefined();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('offers to try again when the results could not be loaded', async () => {
    const user = userEvent.setup();
    let fail = true;
    stubApi({
      ...OTHERS,
      [ROUTE]: () =>
        fail
          ? errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.')
          : jsonResponse(200, CLOSED),
    });
    renderWithQuery(<ResultsView sessionId={SESSION_ID} />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('We couldn’t load the results')).toBeDefined();
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(statValue('Submitted')).toBe('41 / 43'));
  });
});
