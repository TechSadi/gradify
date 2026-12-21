// @vitest-environment jsdom
import type { StudentAttempt } from '@gradify/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens } from '@/features/join/studentApi';
import { errorResponse, jsonResponse } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import type { QueuedAnswer } from './offlineQueue';
import { wasDropped } from './storage';
import { useAttempt } from './useAttempt';
import { createServerClock } from './useServerClock';

const queue = vi.hoisted(() => ({
  loadQueue: vi.fn(),
  clearQueue: vi.fn(async () => {}),
  pruneQueue: vi.fn(),
}));
vi.mock('./offlineQueue', () => queue);

const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const Q1 = '0193b3c4-5d6e-7f80-8a9b-0000000000b1';
const GET = 'GET /api/student/attempt';
const START = 'POST /api/student/attempt/start';
const QUEUED: Record<string, QueuedAnswer> = {
  [Q1]: { response: { optionId: 'o3' }, clientSeq: 4, savedAt: 1 },
};

const attempt = (
  status: StudentAttempt['attempt']['status'] = 'in_progress',
  answers: StudentAttempt['answers'] = {},
): StudentAttempt => ({
  attempt: {
    id: ATTEMPT_ID,
    status,
    startedAt: Date.now(),
    deadlineAt: Date.now() + 600_000,
    questionCount: 0,
  },
  questions: [],
  answers,
  flags: [],
  serverNow: Date.now(),
  monitoring: 'standard',
  instructions: null,
  session: { state: 'open', pausedAt: null },
});

const clock = createServerClock();
const mount = () => renderHook(() => useAttempt(SESSION_ID, 'student-jwt', 'Quiz 3', clock));

beforeEach(() => {
  queue.loadQueue.mockResolvedValue(QUEUED);
  // Never settles: nothing may wait for it.
  queue.pruneQueue.mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('useAttempt', () => {
  it('loads the waiting answers of the attempt before it is ready', async () => {
    let finish: (queued: typeof QUEUED) => void = () => {};
    queue.loadQueue.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    stubApi({ [GET]: () => jsonResponse(200, attempt()) });
    const { result } = mount();
    await waitFor(() => expect(queue.loadQueue).toHaveBeenCalledWith(ATTEMPT_ID));
    expect(result.current.state.status).toBe('loading');
    await act(async () => finish(QUEUED));
    expect(result.current.state).toMatchObject({ status: 'ready', queued: QUEUED });
    expect(queue.pruneQueue).toHaveBeenCalledTimes(1);
    expect(queue.clearQueue).not.toHaveBeenCalled();
  });

  it('also loads them after Start', async () => {
    stubApi({
      [GET]: () => errorResponse(404, 'NOT_FOUND'),
      [START]: () => jsonResponse(200, attempt()),
    });
    const { result } = mount();
    await waitFor(() => expect(result.current.state.status).toBe('not_started'));
    await act(() => result.current.start());
    expect(result.current.state).toMatchObject({ status: 'ready', queued: QUEUED });
    expect(result.current.starting).toBe(false);
  });

  it('drops and forgets answers still waiting when the attempt is already submitted', async () => {
    stubApi({ [GET]: () => jsonResponse(200, attempt('submitted')) });
    const { result } = mount();
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toHaveProperty('queued', {});
    expect(wasDropped(ATTEMPT_ID)).toBe(true);
    expect(queue.clearQueue).toHaveBeenCalledWith(ATTEMPT_ID);
  });

  it('marks nothing dropped when the server has those answers', async () => {
    const saved = { [Q1]: { response: { optionId: 'o3' }, clientSeq: 4 } };
    stubApi({ [GET]: () => jsonResponse(200, attempt('submitted', saved)) });
    const { result } = mount();
    await waitFor(() => expect(result.current.state.status).toBe('ready'));
    expect(result.current.state).toHaveProperty('queued', {});
    expect(wasDropped(ATTEMPT_ID)).toBe(false);
    expect(queue.clearQueue).toHaveBeenCalledWith(ATTEMPT_ID);
  });
});
