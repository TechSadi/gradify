// @vitest-environment jsdom
import type { StudentSessionInfo } from '@gradify/shared';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens, saveSessionInfo } from '@/features/join/studentApi';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { useStudentSession } from './useStudentSession';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace }) }));

const CODE = '482913';
const INFO: StudentSessionInfo = {
  sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000a1',
  joinCode: CODE,
  mode: 'scheduled',
  state: 'open',
  examTitle: 'Data Structures — Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 3,
  timeLimitSec: 900,
  opensAt: null,
  closesAt: null,
  instructions: null,
  monitoring: 'off',
};
const LOOKUP = 'POST /api/student/lookup';
const TOKEN = `POST /api/student/sessions/${INFO.sessionId}/token`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('useStudentSession', () => {
  it('uses the session stored at join and its token, without calling the API', async () => {
    stubApi({});
    saveSessionInfo(CODE, INFO);
    sessionStorage.setItem(`gr_st_${INFO.sessionId}`, 'student-jwt');

    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toEqual({ status: 'ready', info: INFO, token: 'student-jwt' });
  });

  it('looks the code up and refreshes the token from the cookie when the tab has neither', async () => {
    const api = stubApi({
      [LOOKUP]: () => jsonResponse(200, INFO),
      [TOKEN]: () => jsonResponse(200, { accessToken: 'fresh-jwt' }),
    });

    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toEqual({ status: 'ready', info: INFO, token: 'fresh-jwt' });
    expect(api.bodyOf(LOOKUP)).toEqual({ code: CODE });
  });

  it('asks to join again when there is no token and no cookie', async () => {
    stubApi({ [TOKEN]: () => errorResponse(401, 'UNAUTHENTICATED') });
    saveSessionInfo(CODE, INFO);

    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('rejoin'));
  });

  it('asks to join again when the lookup is refused', async () => {
    stubApi({ [LOOKUP]: () => errorResponse(404, 'CODE_NOT_FOUND') });
    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('rejoin'));
  });

  it('asks to join again for a code that is not 6 digits, without calling the API', async () => {
    stubApi({});
    const { result } = renderHook(() => useStudentSession('abc'));
    await waitFor(() => expect(result.current.state.status).toBe('rejoin'));
  });

  it('can try again after a network failure', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
        return url.endsWith('/lookup')
          ? jsonResponse(200, INFO)
          : jsonResponse(200, { accessToken: 'fresh-jwt' });
      }),
    );
    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('error'));

    result.current.retry();
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
  });

  it('lets a live session through: its attempt decides between the exam and the lobby', async () => {
    stubApi({});
    // Stored at join, while the session was still in its lobby.
    const live: StudentSessionInfo = { ...INFO, mode: 'live', state: 'lobby' };
    saveSessionInfo(CODE, live);
    sessionStorage.setItem(`gr_st_${INFO.sessionId}`, 'student-jwt');

    const { result } = renderHook(() => useStudentSession(CODE));
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toEqual({ status: 'ready', info: live, token: 'student-jwt' });
    expect(replace).not.toHaveBeenCalled();
  });
});
