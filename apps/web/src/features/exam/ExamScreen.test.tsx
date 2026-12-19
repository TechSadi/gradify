// @vitest-environment jsdom
import { type StudentAttempt, type StudentSessionInfo, toStudentQuestion } from '@gradify/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens, saveSessionInfo } from '@/features/join/studentApi';
import { expectAccessible } from '@/test/axe';
import { BLANK, errorResponse, jsonResponse, MCQ, TRUE_FALSE } from '@/test/fixtures';
import { stubApi } from '@/test/render';
import { ExamScreen } from './ExamScreen';

// Full-screen flows with user-event and axe, like BuilderScreen and PublishScreen.
vi.setConfig({ testTimeout: 15_000 });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  createSocket: vi.fn(),
  unlock: vi.fn(),
  questionCardRenders: { count: 0 },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/socket', () => ({ createSocket: mocks.createSocket }));
vi.mock('@/lib/sound', () => ({
  unlock: mocks.unlock,
  unlockOnFirstGesture: () => () => {},
  playOneMinute: vi.fn(),
  isMuted: () => false,
  setMuted: vi.fn(),
  subscribeMuted: () => () => {},
}));
// Counts the question's renders, to prove the clock doesn't re-render it.
vi.mock('./QuestionCard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./QuestionCard')>();
  return {
    QuestionCard: (props: ComponentProps<typeof actual.QuestionCard>) => {
      mocks.questionCardRenders.count += 1;
      return <actual.QuestionCard {...props} />;
    },
  };
});

/** What the tests read from an emitted payload. */
type Payload = Partial<{
  attemptId: string;
  questionId: string;
  response: unknown;
  clientSeq: number;
  timeSpentMs: number;
}>;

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
  instructions: 'Calculators are allowed.',
  monitoring: 'standard',
};
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const GET = 'GET /api/student/attempt';
const START = 'POST /api/student/attempt/start';
const SUBMIT = 'POST /api/student/attempt/submit';
const RESULT = { attemptId: ATTEMPT_ID, reason: 'student', score: 2, maxScore: 3, percent: 67 };

function attemptPayload(changes: Partial<StudentAttempt> = {}): StudentAttempt {
  const now = Date.now();
  return {
    attempt: {
      id: ATTEMPT_ID,
      status: 'in_progress',
      startedAt: now,
      deadlineAt: now + 600_000,
      questionCount: 3,
    },
    questions: [MCQ, TRUE_FALSE, BLANK].map((question, index) =>
      toStudentQuestion(question, index + 1),
    ),
    answers: {},
    flags: [],
    serverNow: now,
    monitoring: 'standard',
    instructions: INFO.instructions,
    ...changes,
  };
}

/** A connected socket that acknowledges everything at once. */
function fakeSocket() {
  const sent: { event: string; payload: Payload }[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const app = {
    socket: {
      connected: true,
      on: vi.fn((event: string, fn: (payload: unknown) => void) => {
        listeners.set(event, (listeners.get(event) ?? new Set()).add(fn));
      }),
      off: vi.fn((event: string, fn: (payload: unknown) => void) => {
        listeners.get(event)?.delete(fn);
      }),
    },
    close: vi.fn(),
    emitWithAck: vi.fn(async (event: string, payload: Payload) => {
      sent.push({ event, payload });
      if (event === 'attempt:watch') {
        return {
          ok: true,
          data: {
            status: 'in_progress',
            deadlineAt: 0,
            serverNow: Date.now(),
            sessionState: 'open',
          },
        };
      }
      if (event === 'answer:save') {
        return {
          ok: true,
          data: { savedAt: Date.now(), clientSeq: payload.clientSeq, stale: false },
        };
      }
      return { ok: true, data: { serverNow: Date.now() } };
    }),
  };
  mocks.createSocket.mockReturnValue(app);
  return {
    sent,
    saves: () => sent.filter(({ event }) => event === 'answer:save'),
    /** A server event arriving on the socket. */
    serverSends: async (event: string, payload: unknown) => {
      await waitFor(() => expect(listeners.get(event)?.size).toBeGreaterThan(0));
      act(() => listeners.get(event)?.forEach((fn) => fn(payload)));
    },
  };
}

function joined() {
  saveSessionInfo(CODE, INFO);
  sessionStorage.setItem(`gr_st_${INFO.sessionId}`, 'student-jwt');
}

async function openExam(changes: Partial<StudentAttempt> = {}) {
  joined();
  const socket = fakeSocket();
  const api = stubApi({
    [GET]: () => jsonResponse(200, attemptPayload(changes)),
    [SUBMIT]: () => jsonResponse(200, RESULT),
  });
  const view = render(<ExamScreen code={CODE} />);
  await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
  return { ...view, ...socket, api, ue: userEvent.setup() };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });

beforeEach(() => {
  mocks.questionCardRenders.count = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('ExamScreen', () => {
  it('shows the Start screen for a scheduled exam, then the exam', async () => {
    joined();
    fakeSocket();
    const api = stubApi({
      [GET]: () => errorResponse(404, 'NOT_FOUND'),
      [START]: () => jsonResponse(201, attemptPayload()),
    });
    render(<ExamScreen code={CODE} />);

    await screen.findByRole('heading', { level: 1, name: 'Data Structures — Quiz 3' });
    expect(screen.getByText('Calculators are allowed.')).toBeDefined();
    expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeDefined();
    await userEvent.setup().click(button('Start exam'));

    await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
    expect(mocks.unlock).toHaveBeenCalledTimes(1);
    expect(api.sent.map(({ route }) => route)).toEqual([GET, START]);
    expect(mocks.createSocket).toHaveBeenCalledWith(
      { kind: 'student', sessionId: INFO.sessionId },
      expect.any(Object),
    );
  });

  it('shows the closed card when the window closed before Start', async () => {
    joined();
    fakeSocket();
    stubApi({
      [GET]: () => errorResponse(404, 'NOT_FOUND'),
      [START]: () => errorResponse(409, 'EXAM_CLOSED'),
    });
    render(<ExamScreen code={CODE} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Start exam' }));
    expect(await screen.findByRole('heading', { name: 'This exam is closed' })).toBeDefined();
  });

  it('renews an expired token once and loads the attempt', async () => {
    joined();
    fakeSocket();
    let calls = 0;
    const api = stubApi({
      [GET]: () => {
        calls += 1;
        return calls === 1
          ? errorResponse(401, 'TOKEN_EXPIRED')
          : jsonResponse(200, attemptPayload());
      },
      [`POST /api/student/sessions/${INFO.sessionId}/token`]: () =>
        jsonResponse(200, { accessToken: 'fresh-jwt' }),
    });
    render(<ExamScreen code={CODE} />);
    await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
    expect(api.sent).toHaveLength(3);
  });

  it('asks to join again without a session in this tab', async () => {
    stubApi({ 'POST /api/student/lookup': () => errorResponse(404, 'CODE_NOT_FOUND') });
    const { container } = render(<ExamScreen code={CODE} />);
    expect(await screen.findByRole('heading', { name: 'Join the exam again' })).toBeDefined();
    expect(screen.getByText('Your exam link has expired. Join again with the code.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Join again' }).getAttribute('href')).toBe(
      `/j/${CODE}`,
    );
    await expectAccessible(container);
  });

  it('matches the mockup header and is accessible', async () => {
    const { container } = await openExam();
    expect(screen.getByText('Data Structures — Quiz 3')).toBeDefined();
    expect(screen.getByText('Question 1 of 3 · Multiple choice')).toBeDefined();
    expect(screen.getByRole('timer', { name: 'Time left' }).textContent).toBe('10:00');
    expect(screen.getByRole('status').textContent).toBe('Saved');
    expect(button('Mute sound').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeDefined();
    await expectAccessible(container);
  });

  it('autosaves an answer: Saving…, then Saved', async () => {
    const { ue, saves } = await openExam();
    await ue.click(radio('Stack'));
    expect(screen.getByRole('status').textContent).toBe('Saving…');

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved'));
    expect(saves()[0]?.payload).toMatchObject({
      attemptId: ATTEMPT_ID,
      questionId: MCQ.id,
      response: { optionId: 'o2' },
      clientSeq: 1,
    });
  });

  it('keeps answers from the server and flags from this tab', async () => {
    sessionStorage.setItem(`gr_fl_${ATTEMPT_ID}`, JSON.stringify([TRUE_FALSE.id]));
    await openExam({ answers: { [MCQ.id]: { response: { optionId: 'o3' }, clientSeq: 4 } } });
    expect(radio('Heap').checked).toBe(true);
    expect(button('Question 2, not answered, flagged')).toBeDefined();
  });

  it('flags, moves with Previous / Next and with N, P and F', async () => {
    const { ue } = await openExam();
    await ue.click(button('Flag for review'));
    expect(button('Flagged').getAttribute('aria-pressed')).toBe('true');
    expect(sessionStorage.getItem(`gr_fl_${ATTEMPT_ID}`)).toBe(JSON.stringify([MCQ.id]));

    await ue.click(button('Next'));
    expect(screen.getByText('Question 2 of 3 · True / False')).toBeDefined();
    await ue.click(button('Previous'));
    expect(screen.getByText('Question 1 of 3 · Multiple choice')).toBeDefined();

    await ue.keyboard('n');
    expect(screen.getByText('Question 2 of 3 · True / False')).toBeDefined();
    await ue.keyboard('f');
    expect(button('Flagged')).toBeDefined();
    await ue.keyboard('n');
    // Typing in the answer box types, it doesn't move.
    const blank = screen.getByRole('textbox', { name: 'Your answer' });
    await ue.type(blank, 'pnf');
    expect(screen.getByText('Question 3 of 3 · Fill in the blank')).toBeDefined();
    expect((blank as HTMLInputElement).value).toBe('pnf');
    blank.blur();
    await ue.keyboard('p');
    expect(screen.getByText('Question 2 of 3 · True / False')).toBeDefined();
  });

  it('opens the review dialog on the last question, then locks while submitting', async () => {
    const { ue, api } = await openExam();
    await ue.click(button('Flag for review'));
    await ue.click(radio('Queue'));
    await ue.click(button('Question 3, not answered'));
    await ue.click(button('Review and submit'));

    const dialog = await screen.findByRole('dialog', { name: 'Submit your exam?' });
    expect(within(dialog).getByText('1 of 3 answered')).toBeDefined();
    expect(within(dialog).getByText('2 unanswered')).toBeDefined();
    expect(within(dialog).getByText('1 flagged')).toBeDefined();
    await expectAccessible(dialog);

    // A jump closes the dialog and opens that question.
    await ue.click(within(dialog).getAllByRole('button', { name: 'Question 2' })[0]!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Question 2 of 3 · True / False')).toBeDefined();

    await ue.click(button('Question 3, not answered'));
    await ue.click(button('Review and submit'));
    await ue.click(await screen.findByRole('button', { name: 'Submit exam' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Submitting your answers…')).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Your answer' }).disabled).toBe(
      true,
    );
    expect(button('Previous').disabled).toBe(true);

    // The waiting answers are saved first, then the exam is submitted once and the result shown.
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`));
    expect(api.sent.filter(({ route }) => route === SUBMIT)).toHaveLength(1);
    expect(api.bodyOf(SUBMIT)).toEqual({ submitKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(JSON.parse(sessionStorage.getItem(`gr_rs_${INFO.sessionId}`)!)).toEqual(RESULT);
  });

  it('goes to the result when attempt:submitted arrives from another tab or the server', async () => {
    const { serverSends, api } = await openExam();
    await serverSends('attempt:submitted', { ...RESULT, reason: 'time_up' });
    expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
    expect(JSON.parse(sessionStorage.getItem(`gr_rs_${INFO.sessionId}`)!)).toMatchObject({
      reason: 'time_up',
    });
    expect(api.sent.map(({ route }) => route)).not.toContain(SUBMIT);
  });

  it('goes to the result when the attempt is already submitted', async () => {
    joined();
    fakeSocket();
    const now = Date.now();
    stubApi({
      [GET]: () =>
        jsonResponse(
          200,
          attemptPayload({
            attempt: {
              id: ATTEMPT_ID,
              status: 'submitted',
              startedAt: now - 60_000,
              deadlineAt: now + 60_000,
              questionCount: 3,
            },
          }),
        ),
    });
    render(<ExamScreen code={CODE} />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`));
  });

  it('offers Try again when the submit fails', async () => {
    const { ue, api } = await openExam();
    api.sent.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errorResponse(429, 'RATE_LIMITED', 'Too many requests. Try again soon.')),
    );
    await ue.click(button('Question 3, not answered'));
    await ue.click(button('Review and submit'));
    await ue.click(await screen.findByRole('button', { name: 'Submit exam' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Too many requests. Try again soon.');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('keeps working with Keep working', async () => {
    const { ue } = await openExam();
    await ue.click(button('Question 3, not answered'));
    await ue.click(button('Review and submit'));
    await ue.click(await screen.findByRole('button', { name: 'Keep working' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Submitting your answers…')).toBeNull();
  });

  it('locks at zero', async () => {
    const now = Date.now();
    await openExam({
      attempt: {
        id: ATTEMPT_ID,
        status: 'in_progress',
        startedAt: now - 600_000,
        deadlineAt: now - 1,
        questionCount: 3,
      },
    });
    expect(screen.getByRole('timer', { name: 'Time left' }).textContent).toBe('0:00');
    expect(await screen.findByText('Submitting your answers…')).toBeDefined();
    expect(radio('Stack').disabled).toBe(true);
    // At zero the page submits by itself.
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`));
  });

  it('does not re-render the question when the clock ticks', async () => {
    await openExam();
    const timer = screen.getByRole('timer', { name: 'Time left' });
    const nextTick = async () => {
      const shown = timer.textContent;
      await waitFor(() => expect(timer.textContent).not.toBe(shown), { timeout: 2_500 });
    };
    // Let the socket and the first acks settle, then count across a tick.
    await nextTick();
    const renders = mocks.questionCardRenders.count;
    await nextTick();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(mocks.questionCardRenders.count).toBe(renders);
  }, 10_000);
});
