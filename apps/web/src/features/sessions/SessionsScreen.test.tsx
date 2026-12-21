// @vitest-environment jsdom
import type { PublishResult, SessionListDTO } from '@gradify/shared';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { renderWithQuery, stubApi } from '@/test/render';
import {
  at,
  listOf,
  LOBBY,
  NOW,
  PAST_LIVE,
  PAST_SCHEDULED,
  RUNNING,
  sessionId,
  UPCOMING,
} from './sessionFixtures';
import { SessionsScreen } from './SessionsScreen';
import { fakeTeacherSocket } from './socketFake';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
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

const DUPLICATE: PublishResult = {
  session: {
    id: sessionId(9),
    examId: PAST_LIVE.examId,
    versionNo: 2,
    mode: 'live',
    state: 'lobby',
    joinCode: '777888',
    opensAt: null,
    closesAt: null,
    timeLimitSec: 1_800,
    maxStudents: 150,
    settings: {
      shuffleQuestions: true,
      shuffleOptions: true,
      allowLateJoin: true,
      monitoring: 'standard',
      strictAutoSubmitAfter: null,
      autoSubmitAtZero: true,
      oneMinuteSound: true,
      showScoreAfterSubmit: true,
      graceSec: 10,
    },
    createdAt: NOW.toISOString(),
  },
  joinUrl: 'http://localhost:3000/j/777888',
  qrSvg: '<svg/>',
};

let list: SessionListDTO;
let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  mocks.search.value = '';
  list = listOf([]);
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open(search = '', answers: Parameters<typeof stubApi>[0] = {}) {
  mocks.search.value = search;
  const api = stubApi({ 'GET /api/sessions': () => jsonResponse(200, list), ...answers });
  // Before render: user-event puts its own clipboard in place.
  const ue = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const view = renderWithQuery(<SessionsScreen />);
  return { ...view, ...api, ue };
}

const tabs = () =>
  within(screen.getByRole('tablist', { name: 'Show sessions' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent);
const selectedTab = () =>
  screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')
    ?.textContent;
const rows = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent));

describe('SessionsScreen', () => {
  it('has the page header and New exam', async () => {
    open();
    expect(screen.getByText('Sessions')).toBeDefined();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Live and scheduled sessions' }),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'New exam' }).getAttribute('href')).toBe('/exams/new');
    await screen.findByRole('heading', { name: 'No upcoming sessions' });
  });

  it('counts the live and upcoming sessions and opens on Live now when one is live', async () => {
    list = listOf([RUNNING, LOBBY, UPCOMING, PAST_LIVE]);
    const { container } = open();

    await waitFor(() => expect(tabs()).toEqual(['Live now (2)', 'Upcoming (1)', 'Past']));
    expect(selectedTab()).toBe('Live now (2)');
    expect(rows()).toEqual([
      ['Exam', 'Type', 'When', 'Code', 'Students', 'Actions'],
      [
        `${LOBBY.examTitle}CS 201`,
        'Live',
        'Not started yet',
        '120 034',
        '4 joined',
        'Copy linkOpen live view',
      ],
      [
        `${RUNNING.examTitle}CS 201`,
        'Live',
        'Today, started 14:00',
        '482 913',
        '38 joined',
        'Copy linkOpen live view',
      ],
    ]);
    expect(
      within(screen.getByRole('table'))
        .getAllByRole('link', { name: 'Open live view' })
        .map((link) => link.getAttribute('href')),
    ).toEqual([`/sessions/${LOBBY.id}/live`, `/sessions/${RUNNING.id}/live`]);

    // One LIVE NOW banner per live session, newest first.
    const banners = within(screen.getByRole('list', { name: 'Live sessions' })).getAllByRole(
      'link',
    );
    expect(banners.map((banner) => banner.getAttribute('href'))).toEqual([
      `/sessions/${LOBBY.id}/live`,
      `/sessions/${RUNNING.id}/live`,
    ]);
    expect(
      screen.getByText('Code 482 913 · 38 joined · 21 submitted · started 14:00'),
    ).toBeDefined();
    expect(screen.getAllByText('Open live view →')).toHaveLength(2);

    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('opens on Upcoming when nothing is live, and keeps the tab in the address', async () => {
    list = listOf([UPCOMING, PAST_LIVE]);
    const { ue } = open();

    await waitFor(() => expect(selectedTab()).toBe('Upcoming (1)'));
    expect(tabs()).toEqual(['Live now (0)', 'Upcoming (1)', 'Past']);
    expect(rows()[1]).toEqual([
      `${UPCOMING.examTitle}MATH 152`,
      'Scheduled',
      'Fri 11 Dec, 09:00 to 11:00',
      '615 204',
      'Up to 150',
      'Copy linkOpen live view',
    ]);
    expect(screen.queryByText('LIVE NOW')).toBeNull();

    await ue.click(screen.getByRole('tab', { name: 'Past' }));
    expect(mocks.replace).toHaveBeenCalledWith('/sessions?tab=past', { scroll: false });
  });

  it('shows the tab named in ?tab=', async () => {
    list = listOf([RUNNING, PAST_LIVE, PAST_SCHEDULED]);
    const { container } = open('tab=past');

    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(selectedTab()).toBe('Past');
    expect(rows().slice(1)).toEqual([
      [
        `${PAST_LIVE.examTitle}CS 201`,
        'Live',
        '2 Dec, 14:00',
        '—',
        '41 submitted',
        'Run againView results',
      ],
      [
        `${PAST_SCHEDULED.examTitle}MATH 152`,
        'Scheduled',
        '28 Nov, 09:00 to 18:00',
        '—',
        '57 submitted',
        'Run againView results',
      ],
    ]);
    expect(
      screen
        .getAllByRole('link', { name: 'View results' })
        .map((link) => link.getAttribute('href')),
    ).toEqual([`/sessions/${PAST_LIVE.id}/results`, `/sessions/${PAST_SCHEDULED.id}/results`]);
    // A scheduled session runs again from the publish page, with a new window.
    expect(screen.getByRole('link', { name: 'Run again' }).getAttribute('href')).toBe(
      `/exams/${PAST_SCHEDULED.examId}/publish`,
    );
    expect(screen.queryByText('LIVE NOW')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();

    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('ignores an unknown ?tab=', async () => {
    list = listOf([RUNNING]);
    open('tab=everything');
    await waitFor(() => expect(selectedTab()).toBe('Live now (1)'));
  });

  it.each([
    [
      'live',
      'Nothing live right now',
      'Publish an exam as a live session and it shows up here.',
      true,
    ],
    ['upcoming', 'No upcoming sessions', 'Schedule an exam and it shows up here.', true],
    ['past', 'No past sessions yet', 'Sessions show up here once they end.', false],
  ])('shows an empty state on %s', async (tab, title, description, hasButton) => {
    const { container } = open(`tab=${tab}`);

    const panel = await screen.findByRole('tabpanel');
    expect(await within(panel).findByRole('heading', { name: title })).toBeDefined();
    expect(within(panel).getByText(description)).toBeDefined();
    const button = within(panel).queryByRole('link', { name: 'New exam' });
    expect(button?.getAttribute('href') ?? null).toBe(hasButton ? '/exams/new' : null);
    expect(screen.queryByRole('table')).toBeNull();

    vi.useRealTimers();
    await expectAccessible(container);
  });

  it('shows skeleton rows while loading', () => {
    stubApi({ 'GET /api/sessions': () => new Promise<Response>(() => {}) });
    userEvent.setup();
    renderWithQuery(<SessionsScreen />);

    expect(screen.getByRole('status').textContent).toBe('Loading your sessions…');
    expect(tabs()).toEqual(['Live now', 'Upcoming', 'Past']);
  });

  it('tries again when the sessions can’t be loaded', async () => {
    const { ue } = open('', {
      'GET /api/sessions': () => errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.'),
    });
    expect(await screen.findByText('We couldn’t load your sessions.')).toBeDefined();

    list = listOf([RUNNING]);
    stubApi({ 'GET /api/sessions': () => jsonResponse(200, list) });
    await ue.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('table')).toBeDefined();
  });

  it('copies the join link of a row', async () => {
    list = listOf([RUNNING]);
    const { ue } = open('tab=live');

    const button = await screen.findByRole('button', { name: 'Copy link' });
    // Browsers don't name a button from a status region inside it (WCAG 4.1.2).
    expect(within(button).queryByRole('status')).toBeNull();
    await ue.click(button);

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeDefined();
    expect(screen.getByText('Link copied', { selector: '[role="status"]' })).toBeDefined();
    expect(await navigator.clipboard.readText()).toBe('http://localhost:3000/j/482913');
  });

  it('runs a live session again in a new lobby and opens its live view', async () => {
    list = listOf([PAST_LIVE]);
    const { ue, sent } = open('tab=past', {
      [`POST /api/sessions/${PAST_LIVE.id}/duplicate`]: () => jsonResponse(201, DUPLICATE),
    });

    await ue.click(await screen.findByRole('button', { name: 'Run again' }));

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/sessions/${DUPLICATE.session.id}/live`),
    );
    expect(mocks.toast.success).toHaveBeenCalledWith('New session ready. Code 777 888.');
    expect(sent.map(({ route }) => route)).toContain(
      `POST /api/sessions/${PAST_LIVE.id}/duplicate`,
    );
  });

  it('says why Run again failed', async () => {
    list = listOf([PAST_LIVE]);
    const { ue } = open('tab=past', {
      [`POST /api/sessions/${PAST_LIVE.id}/duplicate`]: () =>
        errorResponse(409, 'INVALID_TRANSITION', 'Publish this exam again to run it.'),
    });

    await ue.click(await screen.findByRole('button', { name: 'Run again' }));

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith('Publish this exam again to run it.'),
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('moves a session from Live now to Past when it ends, without a reload', async () => {
    list = listOf([RUNNING]);
    open();
    await waitFor(() => expect(tabs()).toEqual(['Live now (1)', 'Upcoming (0)', 'Past']));
    await fake.connect();

    list = listOf([{ ...RUNNING, state: 'ended', joinCode: null, endedAt: at(12, 9, 14, 31) }]);
    await fake.send('sessions:changed', { sessionId: RUNNING.id });

    await waitFor(() => expect(tabs()).toEqual(['Live now (0)', 'Upcoming (0)', 'Past']));
    // The page stays on the tab it opened on.
    expect(selectedTab()).toBe('Live now (0)');
    expect(screen.getByRole('heading', { name: 'Nothing live right now' })).toBeDefined();
    expect(screen.queryByText('LIVE NOW')).toBeNull();
  });

  it('moves a session from Upcoming to Live now when its window opens', async () => {
    const soon = { ...UPCOMING, opensAt: at(12, 9, 14, 35), closesAt: at(12, 9, 16) };
    list = listOf([soon]);
    open();
    await waitFor(() => expect(tabs()).toEqual(['Live now (0)', 'Upcoming (1)', 'Past']));

    list = listOf([{ ...soon, state: 'open' }], Date.parse(soon.opensAt) + 1_000);
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000 + 1_000));

    await waitFor(() => expect(tabs()).toEqual(['Live now (1)', 'Upcoming (0)', 'Past']));
  });
});
