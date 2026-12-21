// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { useSessions } from './api';
import { at, listOf, LOBBY, NOW, OPEN, RUNNING, UPCOMING } from './sessionFixtures';
import { fakeTeacherSocket } from './socketFake';
import { useSessionUpdates } from './useSessionUpdates';

const mocks = vi.hoisted(() => ({ createSocket: vi.fn() }));
vi.mock('@/lib/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/socket')>()),
  createSocket: mocks.createSocket,
}));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const useBoth = () => {
  useSessionUpdates();
  return useSessions();
};

let fake: ReturnType<typeof fakeTeacherSocket>;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake = fakeTeacherSocket();
  mocks.createSocket.mockReturnValue(fake.app);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const requests = (sent: { route: string }[], route: string) =>
  sent.filter((call) => call.route === route).length;

describe('useSessionUpdates', () => {
  it('opens one teacher socket and closes it on the way out', () => {
    stubApi({ 'GET /api/sessions': () => jsonResponse(200, listOf([])) });
    const { unmount } = renderHook(useBoth, { wrapper });

    expect(mocks.createSocket).toHaveBeenCalledTimes(1);
    expect(mocks.createSocket).toHaveBeenCalledWith({ kind: 'teacher' });
    unmount();
    expect(fake.close).toHaveBeenCalled();
    expect(fake.listeners('sessions:changed')).toBe(0);
  });

  it('fetches the sessions, the dashboard and the exams again on sessions:changed', async () => {
    const { sent } = stubApi({ 'GET /api/sessions': () => jsonResponse(200, listOf([RUNNING])) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await fake.send('sessions:changed', { sessionId: RUNNING.id });

    await waitFor(() => expect(requests(sent, 'GET /api/sessions')).toBe(2));
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['sessions'], ['dashboard'], ['exams']]));
  });

  it('fetches again after a reconnect, which may have missed an event', async () => {
    const { sent } = stubApi({ 'GET /api/sessions': () => jsonResponse(200, listOf([])) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await fake.connect();
    expect(requests(sent, 'GET /api/sessions')).toBe(1);
    await fake.disconnect();
    await fake.connect();

    await waitFor(() => expect(requests(sent, 'GET /api/sessions')).toBe(2));
  });

  it('fetches once when the next window opens, and not before', async () => {
    const soon = { ...UPCOMING, opensAt: at(12, 9, 14, 35), closesAt: at(12, 9, 16) };
    const { sent } = stubApi({
      'GET /api/sessions': () => jsonResponse(200, listOf([soon, LOBBY])),
    });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(requests(sent, 'GET /api/sessions')).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(61_000));

    await waitFor(() => expect(requests(sent, 'GET /api/sessions')).toBe(2));
  });

  it('times the next boundary with the server’s clock', async () => {
    // The server is 2 minutes ahead: the window opening at 14:35 is 3 minutes away, not 5.
    const soon = { ...UPCOMING, opensAt: at(12, 9, 14, 35), closesAt: at(12, 9, 16) };
    const { sent } = stubApi({
      'GET /api/sessions': () => jsonResponse(200, listOf([soon], NOW.getTime() + 2 * 60_000)),
    });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000 + 2_000));

    await waitFor(() => expect(requests(sent, 'GET /api/sessions')).toBe(2));
  });

  it('sets no timer while nothing changes on its own', async () => {
    const paused = { ...RUNNING, state: 'paused' as const, pausedAt: at(12, 9, 14, 20) };
    const { sent } = stubApi({
      'GET /api/sessions': () => jsonResponse(200, listOf([LOBBY, paused])),
    });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    await act(() => vi.advanceTimersByTimeAsync(24 * 60 * 60_000));

    expect(requests(sent, 'GET /api/sessions')).toBe(1);
  });

  it('keeps one timer, set again after every fetch', async () => {
    let list = listOf([RUNNING, OPEN]);
    const { sent } = stubApi({ 'GET /api/sessions': () => jsonResponse(200, list) });
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());

    // RUNNING ends at 14:45; after that fetch, OPEN closes at 18:00.
    list = listOf([OPEN], Date.parse(RUNNING.endsAt ?? '') + 1_000);
    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000 + 2_000));
    await waitFor(() => expect(requests(sent, 'GET /api/sessions')).toBe(2));
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
    expect(requests(sent, 'GET /api/sessions')).toBe(2);
  });
});
