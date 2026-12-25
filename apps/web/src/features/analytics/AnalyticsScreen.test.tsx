// @vitest-environment jsdom
import type { SessionListDTO } from '@gradify/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  at,
  listOf,
  LOBBY,
  NOW,
  OPEN,
  PAST_LIVE,
  PAST_SCHEDULED,
  RUNNING,
  UPCOMING,
} from '@/features/sessions/sessionFixtures';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import { AnalyticsScreen } from './AnalyticsScreen';

const mocks = vi.hoisted(() => ({
  createSocket: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

let list: SessionListDTO;
let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  list = listOf([]);
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(answers: Parameters<typeof stubApi>[0] = {}) {
  stubApi({ 'GET /api/sessions': () => jsonResponse(200, list), ...answers });
  const ue = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  return { ...renderWithQuery(<AnalyticsScreen />), ue };
}

const titles = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.firstElementChild?.querySelector('p')?.textContent);

describe('AnalyticsScreen', () => {
  it('lists running sessions first, then ended ones, and leaves out scheduled ones', async () => {
    list = listOf([PAST_SCHEDULED, UPCOMING, RUNNING, PAST_LIVE, OPEN, LOBBY]);
    const { container } = open();

    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeDefined();
    await screen.findByRole('table');
    expect(screen.getByRole('region', { name: 'Sessions table' })).toBeDefined();

    // Live: newest first. Past: latest ended first.
    expect(titles()).toEqual([
      LOBBY.examTitle,
      RUNNING.examTitle,
      OPEN.examTitle,
      PAST_LIVE.examTitle,
      PAST_SCHEDULED.examTitle,
    ]);
    expect(screen.queryByText(UPCOMING.examTitle)).toBeNull();

    expect(
      screen
        .getAllByRole('link', { name: 'View results' })
        .map((link) => link.getAttribute('href')),
    ).toEqual(
      [LOBBY, RUNNING, OPEN, PAST_LIVE, PAST_SCHEDULED].map(
        (session) => `/sessions/${session.id}/results`,
      ),
    );
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Run again' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();

    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('shows an empty state when only scheduled sessions exist', async () => {
    list = listOf([UPCOMING]);
    const { container } = open();

    expect(
      await screen.findByRole('heading', { name: 'No sessions to analyse yet' }),
    ).toBeDefined();
    expect(screen.getByText('Sessions appear here once they start.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();

    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('shows skeleton rows while loading', () => {
    stubApi({ 'GET /api/sessions': () => new Promise<Response>(() => {}) });
    userEvent.setup();
    renderWithQuery(<AnalyticsScreen />);

    expect(screen.getByRole('status').textContent).toBe('Loading your sessions…');
  });

  it('tries again when the sessions can’t be loaded', async () => {
    const { container } = open({
      'GET /api/sessions': () => errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.'),
    });
    expect(await screen.findByText('We couldn’t load your sessions.')).toBeDefined();
    vi.useRealTimers();
    await expectAccessible(container);

    const ue = userEvent.setup();
    list = listOf([RUNNING]);
    stubApi({ 'GET /api/sessions': () => jsonResponse(200, list) });
    await ue.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('table')).toBeDefined();
  });

  it('adds a session when it starts, without a reload', async () => {
    list = listOf([UPCOMING]);
    open();
    await screen.findByRole('heading', { name: 'No sessions to analyse yet' });
    await fake.connect();

    list = listOf([{ ...UPCOMING, state: 'open', opensAt: at(12, 9, 14, 30) }]);
    await fake.send('sessions:changed', { sessionId: UPCOMING.id });

    await waitFor(() => expect(titles()).toEqual([UPCOMING.examTitle]));
  });
});
