// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { fakeTeacherSocket } from '@/features/sessions/socketFake';
import { resultsKey, studentsKey, trendsKey } from './api';
import { SESSION_ID } from './resultsFixtures';
import { useResultsLiveUpdates } from './useResultsLiveUpdates';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

const OTHER_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a99';
const counts = (submitted: number) => ({
  joined: 12,
  waiting: 0,
  answering: 12 - submitted,
  submitted,
  disconnected: 0,
  flagged: 0,
});
const update = (submitted: number, sessionId = SESSION_ID) => ({
  sessionId,
  counts: counts(submitted),
  rows: [],
});

let client: QueryClient;
let fake: ReturnType<typeof fakeTeacherSocket>;
let invalidate: MockInstance<QueryClient['invalidateQueries']>;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const renderLive = (props: { isUnderWay: boolean; submitted: number | undefined }) =>
  renderHook(
    ({ isUnderWay, submitted }) => useResultsLiveUpdates(SESSION_ID, isUnderWay, submitted),
    { wrapper, initialProps: props },
  );
/** How many times this session's results were fetched again. */
const refreshes = () =>
  invalidate.mock.calls.filter(
    ([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(resultsKey(SESSION_ID)),
  ).length;

beforeEach(() => {
  client = new QueryClient();
  invalidate = vi.spyOn(client, 'invalidateQueries');
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => vi.clearAllMocks());

describe('useResultsLiveUpdates', () => {
  it('opens no socket for a session that has ended', () => {
    renderLive({ isUnderWay: false, submitted: 41 });
    expect(mocks.createSocket).not.toHaveBeenCalled();
  });

  it('watches the session on connect, and unwatches and closes on the way out', async () => {
    const { unmount } = renderLive({ isUnderWay: true, submitted: 0 });
    expect(mocks.createSocket).toHaveBeenCalledWith({ kind: 'teacher' });

    await fake.connect();
    expect(fake.app.emitWithAck).toHaveBeenCalledWith('live:watch', { sessionId: SESSION_ID });

    unmount();
    expect(fake.app.emitWithAck).toHaveBeenCalledWith('live:unwatch', { sessionId: SESSION_ID });
    expect(fake.close).toHaveBeenCalled();
    expect(fake.listeners('roster:update')).toBe(0);
    expect(fake.listeners('session:ended')).toBe(0);
  });

  it('fetches again only when the number submitted changes', async () => {
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();

    await fake.send('roster:update', update(2));
    expect(refreshes()).toBe(0);
    await fake.send('roster:update', update(3));
    expect(refreshes()).toBe(1);
    await fake.send('roster:update', update(3));
    expect(refreshes()).toBe(1);
    await fake.send('roster:update', update(5, OTHER_ID));
    expect(refreshes()).toBe(1);
  });

  it('fetches again when a student joins, so the submissions list follows the roster', async () => {
    renderHook(() => useResultsLiveUpdates(SESSION_ID, true, 2, 12), { wrapper });
    await fake.connect();

    await fake.send('roster:update', update(2));
    expect(refreshes()).toBe(0);
    await fake.send('roster:update', { ...update(2), counts: { ...counts(2), joined: 13 } });
    expect(refreshes()).toBe(1);
  });

  it('fetches again when a student gets a new monitoring flag, not on progress alone', async () => {
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();
    const row = (flagCount: number, answered: number) => ({
      participantId: OTHER_ID,
      name: 'Awa',
      joinedAt: 1,
      submittedAt: null,
      status: 'answering' as const,
      answered,
      total: 10,
      score: null,
      flagCount,
      lastFlag: flagCount === 0 ? null : { type: 'tab_hidden' as const, at: 2 },
      noFullscreen: false,
    });

    await fake.send('roster:update', { ...update(2), rows: [row(0, 1)] });
    await fake.send('roster:update', { ...update(2), rows: [row(0, 2)] });
    expect(refreshes()).toBe(0);
    await fake.send('roster:update', {
      ...update(2),
      counts: { ...counts(2), flagged: 1 },
      rows: [row(1, 2)],
    });
    expect(refreshes()).toBe(1);
    // A second flag for the same student leaves `flagged` at 1 but still changes the row.
    await fake.send('roster:update', {
      ...update(2),
      counts: { ...counts(2), flagged: 1 },
      rows: [row(2, 2)],
    });
    expect(refreshes()).toBe(2);
  });

  it('fetches again once when a student’s browser turns out to have no full screen', async () => {
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();
    const row = (noFullscreen: boolean, answered: number) => ({
      participantId: OTHER_ID,
      name: 'Awa',
      joinedAt: 1,
      submittedAt: null,
      status: 'answering' as const,
      answered,
      total: 10,
      score: null,
      flagCount: 0,
      lastFlag: null,
      noFullscreen,
    });

    await fake.send('roster:update', { ...update(2), rows: [row(false, 1)] });
    expect(refreshes()).toBe(0);
    await fake.send('roster:update', { ...update(2), rows: [row(true, 1)] });
    expect(refreshes()).toBe(1);
    await fake.send('roster:update', { ...update(2), rows: [row(true, 2)] });
    expect(refreshes()).toBe(1);
  });

  it('marks the students and trends stale along with the results', async () => {
    client.setQueryData(studentsKey(SESSION_ID), { students: [] });
    client.setQueryData(trendsKey(SESSION_ID), { sessions: [] });
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();

    await fake.send('roster:update', update(3));
    expect(client.getQueryState(studentsKey(SESSION_ID))?.isInvalidated).toBe(true);
    expect(client.getQueryState(trendsKey(SESSION_ID))?.isInvalidated).toBe(true);
  });

  it('compares with the last results fetched', async () => {
    const { rerender } = renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();

    rerender({ isUnderWay: true, submitted: 4 });
    await fake.send('roster:update', update(4));
    expect(refreshes()).toBe(0);
  });

  it('fetches again when the session ends', async () => {
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();

    await fake.send('session:ended', { sessionId: OTHER_ID, reason: 'teacher', serverNow: 1 });
    expect(refreshes()).toBe(0);
    await fake.send('session:ended', { sessionId: SESSION_ID, reason: 'teacher', serverNow: 1 });
    expect(refreshes()).toBe(1);
  });

  it('fetches again after a reconnect, which may have missed an update', async () => {
    renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();
    expect(refreshes()).toBe(0);

    await fake.disconnect();
    await fake.connect();

    expect(refreshes()).toBe(1);
    expect(
      (fake.app.emitWithAck.mock.calls as unknown as [string][]).filter(
        ([event]) => event === 'live:watch',
      ),
    ).toHaveLength(2);
  });

  it('closes the socket once the session has ended', async () => {
    const { rerender } = renderLive({ isUnderWay: true, submitted: 2 });
    await fake.connect();

    rerender({ isUnderWay: false, submitted: 12 });

    expect(fake.close).toHaveBeenCalled();
  });
});
