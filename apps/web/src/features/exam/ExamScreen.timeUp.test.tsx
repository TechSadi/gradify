// @vitest-environment jsdom
import { type StudentAttempt, type StudentSessionInfo, toStudentQuestion } from '@gradify/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens, saveSessionInfo } from '@/features/join/studentApi';
import { errorResponse, jsonResponse, MCQ } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { ExamScreen } from './ExamScreen';
import { serverClock } from './useServerClock';

// The timer reaching 0 while this device doesn't know about a pause or a resume
// (docs/ARCHITECTURE.md, The clock and Submit).

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  createSocket: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));
vi.mock('./offlineQueue', () => ({
  loadQueue: async () => ({}),
  clearQueue: async () => {},
  pruneQueue: async () => {},
  putAnswer: async () => {},
  removeAnswer: async () => {},
}));

const START = 1_765_000_000_000;
const CODE = '482913';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const GET = 'GET /api/student/attempt';
const SUBMIT = 'POST /api/student/attempt/submit';
const RESULT = { attemptId: ATTEMPT_ID, reason: 'time_up', score: 1, maxScore: 1, percent: 100 };
const INFO: StudentSessionInfo = {
  sessionId: SESSION_ID,
  joinCode: CODE,
  mode: 'live',
  state: 'running',
  examTitle: 'Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 1,
  timeLimitSec: 10,
  opensAt: null,
  closesAt: null,
  instructions: null,
  monitoring: 'standard',
};

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The exam with 10 seconds left, on a network and a server the test controls. */
async function openExam() {
  const server = {
    deadlineAt: START + 10_000,
    pausedAt: null as number | null,
    /** False: every request fails to reach the server. */
    network: true,
    /** Overrides the answer to a submit. */
    submit: null as null | (() => Response | Promise<Response>),
  };
  const attempt = (): StudentAttempt => ({
    attempt: {
      id: ATTEMPT_ID,
      status: 'in_progress',
      startedAt: START,
      deadlineAt: server.deadlineAt,
      questionCount: 1,
    },
    questions: [toStudentQuestion(MCQ, 1)],
    answers: {},
    flags: [],
    serverNow: Date.now(),
    monitoring: 'standard',
    instructions: null,
    session: { state: server.pausedAt ? 'paused' : 'running', pausedAt: server.pausedAt },
  });
  const online = (answer: () => Response | Promise<Response>) => () => {
    if (!server.network) throw new TypeError('Failed to fetch');
    return answer();
  };
  const api = stubApi({
    [GET]: online(() => jsonResponse(200, attempt())),
    [SUBMIT]: online(() => {
      if (server.submit) return server.submit();
      if (server.pausedAt === null) return jsonResponse(200, RESULT);
      return errorResponse(409, 'SESSION_PAUSED', 'Paused by your teacher.');
    }),
  });

  const listeners = new Map<string, Set<(payload?: unknown) => void>>();
  const socket = {
    connected: true,
    on: (event: string, fn: () => void) =>
      listeners.set(event, (listeners.get(event) ?? new Set()).add(fn)),
    off: (event: string, fn: () => void) => listeners.get(event)?.delete(fn),
  };
  const saves: unknown[] = [];
  const emitWithAck = vi.fn(async (event: string, payload: { clientSeq?: number }) => {
    // Sent, but never answered.
    if (!server.network) return new Promise(() => {});
    if (event === 'attempt:watch') {
      const { deadlineAt, pausedAt } = server;
      return {
        ok: true,
        data: {
          status: 'in_progress',
          deadlineAt,
          serverNow: Date.now(),
          sessionState: pausedAt ? 'paused' : 'running',
          pausedAt,
        },
      };
    }
    if (event === 'answer:save') {
      if (server.pausedAt !== null) {
        return { ok: false, error: { code: 'SESSION_PAUSED', message: 'Paused.' } };
      }
      saves.push(payload);
      return {
        ok: true,
        data: { savedAt: Date.now(), clientSeq: payload.clientSeq, stale: false },
      };
    }
    return { ok: true, data: { serverNow: Date.now() } };
  });
  mocks.createSocket.mockReturnValue({
    socket,
    emitWithAck,
    close: vi.fn(),
    reconnectNow: vi.fn(),
  });
  const fire = (event: string, payload?: unknown) =>
    act(async () => listeners.get(event)?.forEach((fn) => fn(payload)));

  saveSessionInfo(CODE, INFO);
  sessionStorage.setItem(`gr_st_${SESSION_ID}`, 'student-jwt');
  render(<ExamScreen code={CODE} />);
  await wait(0);
  expect(timer()).toBe('0:10');
  return {
    server,
    saves,
    fire,
    count: (route: string) => api.sent.filter((call) => call.route === route).length,
    submitBodies: () => api.sent.filter(({ route }) => route === SUBMIT).map(({ body }) => body),
    drop: async () => {
      server.network = false;
      socket.connected = false;
      await fire('disconnect');
    },
    reconnect: async () => {
      server.network = true;
      window.dispatchEvent(new Event('online'));
      socket.connected = true;
      await fire('connect');
      await wait(0);
    },
    pause: (pausedAt: number) => {
      server.pausedAt = pausedAt;
      return fire('session:paused', { sessionId: SESSION_ID, pausedAt, serverNow: Date.now() });
    },
    resume: (endsAt: number) => {
      server.deadlineAt = endsAt;
      server.pausedAt = null;
      return fire('session:resumed', { sessionId: SESSION_ID, endsAt, serverNow: Date.now() });
    },
  };
}

const timer = () => screen.getByRole('timer', { name: 'Time left', hidden: true }).textContent;
const overlay = () => screen.queryByRole('dialog', { name: 'Paused by your teacher' });
const isSubmitting = () => screen.queryByText('Submitting your answers…') !== null;
const radio = () => screen.getByRole<HTMLInputElement>('radio', { name: 'Stack', hidden: true });
const isDone = () => mocks.replace.mock.calls.length > 0;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  // The page's clock lives as long as the module: forget what the last test read.
  for (let i = 0; i < 3; i += 1) serverClock.sample(Date.now());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('time is up', () => {
  it('submits at once while connected, without asking for the clock first', async () => {
    const { count } = await openExam();
    await wait(10_000);
    expect(count(SUBMIT)).toBe(1);
    expect(count(GET)).toBe(1);
    expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
  });

  it('offline, and really up: submits once the server has confirmed it', async () => {
    const { count, drop, reconnect } = await openExam();
    await drop();
    await wait(30_000);
    expect(timer()).toBe('0:00');
    expect(isSubmitting()).toBe(true);
    expect(radio().disabled).toBe(true);
    expect(count(SUBMIT)).toBe(0);
    await reconnect();
    expect(count(SUBMIT)).toBe(1);
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(`/exam/${CODE}/done`);
  });

  it('offline during a pause: overlay, answers kept, and submits when time ends', async () => {
    const { server, saves, count, drop, reconnect, resume } = await openExam();
    await drop();
    fireEvent.click(radio());
    // Paused with 5 seconds left.
    server.pausedAt = START + 5_000;
    await wait(30_000);
    expect(isSubmitting()).toBe(true);

    await reconnect();
    expect(count(SUBMIT)).toBe(0);
    expect(overlay()).not.toBeNull();
    expect(isSubmitting()).toBe(false);
    expect(timer()).toBe('0:05');
    await wait(60_000);
    expect(count(SUBMIT)).toBe(0);
    expect(saves).toHaveLength(0);

    await resume(Date.now() + 5_000);
    await wait(500);
    expect(overlay()).toBeNull();
    expect(radio().disabled).toBe(false);
    expect(radio().checked).toBe(true);
    expect(saves).toHaveLength(1);
    expect(isDone()).toBe(false);
    // The timer expires a second time.
    await wait(5_000);
    expect(count(SUBMIT)).toBe(1);
    expect(isDone()).toBe(true);
  });

  it('offline during a pause and its resume: goes on with the time left', async () => {
    const { server, count, drop, reconnect } = await openExam();
    await drop();
    await wait(30_000);
    expect(isSubmitting()).toBe(true);
    server.deadlineAt = START + 45_000;
    await reconnect();
    expect(count(SUBMIT)).toBe(0);
    expect(isSubmitting()).toBe(false);
    expect(overlay()).toBeNull();
    expect(radio().disabled).toBe(false);
    expect(timer()).toBe('0:15');
    await wait(15_000);
    expect(count(SUBMIT)).toBe(1);
    expect(isDone()).toBe(true);
  });

  it('with the socket blocked, asks over HTTP before it submits', async () => {
    const { server, count, drop } = await openExam();
    await drop();
    await wait(12_000);
    expect(count(SUBMIT)).toBe(0);
    // Only HTTP is back, and there is time left.
    server.deadlineAt = START + 60_000;
    server.network = true;
    await wait(10_000);
    expect(count(SUBMIT)).toBe(0);
    expect(isSubmitting()).toBe(false);
    expect(radio().disabled).toBe(false);
    // Really up now: it doesn't wait for the socket.
    await wait(40_000);
    expect(count(SUBMIT)).toBe(1);
    expect(isDone()).toBe(true);
  });

  it('asks again when a submit was lost on a connection that only looked open', async () => {
    const { server, count, reconnect } = await openExam();
    server.network = false;
    await wait(11_000);
    expect(count(SUBMIT)).toBe(1);
    await wait(20_000);
    expect(count(SUBMIT)).toBe(1);
    server.deadlineAt = START + 60_000;
    await reconnect();
    expect(count(SUBMIT)).toBe(1);
    expect(isSubmitting()).toBe(false);
    expect(radio().disabled).toBe(false);
  });

  it('refused because of a pause: overlay, no error, then submits after the resume', async () => {
    const { server, count, submitBodies, resume } = await openExam();
    // Paused with a second left; session:paused hasn't arrived.
    server.pausedAt = START + 9_000;
    await wait(10_000);
    expect(count(SUBMIT)).toBe(1);
    expect(overlay()).not.toBeNull();
    expect(isSubmitting()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    // The real moment of the pause, from the server.
    expect(timer()).toBe('0:01');
    await wait(60_000);
    expect(count(SUBMIT)).toBe(1);

    await resume(Date.now() + 1_000);
    expect(isDone()).toBe(false);
    await wait(1_000);
    expect(count(SUBMIT)).toBe(2);
    const [first, second] = submitBodies();
    expect(second).toEqual(first);
    expect(isDone()).toBe(true);
  });

  it('is called off by a pause that arrives while it is on its way', async () => {
    const { server, count, pause, resume } = await openExam();
    let answer: (response: Response) => void = () => {};
    server.submit = () => new Promise((resolve) => (answer = resolve));
    await wait(10_000);
    expect(isSubmitting()).toBe(true);
    await pause(START + 9_500);
    expect(isSubmitting()).toBe(false);
    expect(overlay()).not.toBeNull();

    // The refusal comes after the resume: it is old news.
    await resume(START + 40_000);
    await act(async () => answer(errorResponse(409, 'SESSION_PAUSED')));
    expect(overlay()).toBeNull();
    expect(radio().disabled).toBe(false);
    server.submit = null;
    await wait(30_000);
    expect(count(SUBMIT)).toBe(2);
    expect(isDone()).toBe(true);
  });
});

describe('a submit by the student', () => {
  const submitByHand = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Review and submit' }));
    await wait(0);
    fireEvent.click(screen.getByRole('button', { name: 'Submit exam' }));
    await wait(0);
  };

  it('refused because of a pause: overlay, no error, and works after the resume', async () => {
    const { server, count, resume } = await openExam();
    server.pausedAt = START + 1_000;
    await wait(1_000);
    await submitByHand();
    expect(count(SUBMIT)).toBe(1);
    expect(overlay()).not.toBeNull();
    expect(isSubmitting()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();

    await wait(5_000);
    await resume(Date.now() + 9_000);
    expect(overlay()).toBeNull();
    expect(radio().disabled).toBe(false);
    await submitByHand();
    expect(count(SUBMIT)).toBe(2);
    expect(isDone()).toBe(true);
  });

  it('is not left paused when the resume overtook the refusal', async () => {
    const { server, pause, resume } = await openExam();
    let answer: (response: Response) => void = () => {};
    server.submit = () => new Promise((resolve) => (answer = resolve));
    await submitByHand();
    await pause(START);
    await resume(START + 10_000);
    await act(async () => answer(errorResponse(409, 'SESSION_PAUSED')));
    await wait(0);
    expect(overlay()).toBeNull();
    expect(isSubmitting()).toBe(false);
    expect(radio().disabled).toBe(false);
  });

  it('sent offline still goes with time left', async () => {
    const { count, drop, reconnect } = await openExam();
    await drop();
    await submitByHand();
    await wait(3_000);
    expect(isSubmitting()).toBe(true);
    await reconnect();
    expect(isDone()).toBe(true);
    expect(count(GET)).toBe(1);
  });
});
