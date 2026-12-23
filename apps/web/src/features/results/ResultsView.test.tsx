// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { ResultsView } from './ResultsView';
import { CLOSED, RUNNING_EMPTY, SESSION_ID } from './resultsFixtures';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

const ROUTE = `GET /api/sessions/${SESSION_ID}/results`;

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
    stubApi({ [ROUTE]: () => jsonResponse(200, CLOSED) });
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
    expect(screen.getByRole('link', { name: 'Back to overview' })).toBeDefined();
    // Exports come in a later step; a closed session needs no socket.
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
    expect(screen.queryByText('Live')).toBeNull();
    expect(mocks.createSocket).not.toHaveBeenCalled();
    await expectAccessible(container);
  });

  it('says nobody has submitted yet, with dashes for the stats and a Live badge', async () => {
    stubApi({ [ROUTE]: () => jsonResponse(200, RUNNING_EMPTY) });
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

  it('switches tabs with the mouse and the keyboard, keeping the stats', async () => {
    const user = userEvent.setup();
    stubApi({ [ROUTE]: () => jsonResponse(200, CLOSED) });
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
    expect(screen.getByRole('tabpanel', { name: 'Questions' })).toBeDefined();
    expect(screen.getByText("This screen isn't built yet")).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Score distribution' })).toBeNull();
    expect(statValue('Submitted')).toBe('41 / 43');

    await user.keyboard('{ArrowRight}');
    expect(tabs.getByRole('tab', { name: 'Students' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Students' })).toBeDefined();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('heading', { level: 2, name: 'Score distribution' })).toBeDefined();
  });

  it.each([
    [404, 'NOT_FOUND'],
    [400, 'VALIDATION_ERROR'],
  ])('says the session was not found on %s', async (status, code) => {
    stubApi({ [ROUTE]: () => errorResponse(status, code) });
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
