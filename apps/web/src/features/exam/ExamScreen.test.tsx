// @vitest-environment jsdom
import { type StudentAttempt, type StudentSessionInfo, toStudentQuestion } from '@gradify/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useCallback } from 'react';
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
  /** What ExamScreen gives useAnswer and useSubmit, and how often it calls leave(). */
  answerOptions: vi.fn(),
  submitOptions: vi.fn(),
  leave: vi.fn(),
  /** When set, answer:save is refused with it. */
  saveRefusal: null as null | { code: string; message: string },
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
// The real hooks, noting what the screen passes on.
vi.mock('./useAnswer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useAnswer')>();
  return {
    ...actual,
    useAnswer: (options: Parameters<typeof actual.useAnswer>[0]) => {
      mocks.answerOptions(options);
      const result = actual.useAnswer(options);
      const { leave } = result;
      const noted = useCallback(() => {
        mocks.leave();
        leave();
      }, [leave]);
      return { ...result, leave: noted };
    },
  };
});
vi.mock('./useSubmit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useSubmit')>();
  return {
    ...actual,
    useSubmit: (options: Parameters<typeof actual.useSubmit>[0]) => {
      mocks.submitOptions(options);
      return actual.useSubmit(options);
    },
  };
});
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
    session: { state: 'open', pausedAt: null },
    ...changes,
  };
}

/**
 * A connected socket that acknowledges everything at once. attempt:watch reports the session
 * as the attempt GET does.
 */
function fakeSocket(session: StudentAttempt['session'] = { state: 'open', pausedAt: null }) {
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
    reconnectNow: vi.fn(),
    emitWithAck: vi.fn(async (event: string, payload: Payload) => {
      sent.push({ event, payload });
      if (event === 'attempt:watch') {
        return {
          ok: true,
          data: {
            status: 'in_progress',
            // Null: the page keeps the deadline it loaded with.
            deadlineAt: null,
            serverNow: Date.now(),
            sessionState: session.state,
            pausedAt: session.pausedAt,
          },
        };
      }
      if (event === 'answer:save' && mocks.saveRefusal) {
        return { ok: false, error: mocks.saveRefusal };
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
  const fire = (event: string, payload?: unknown) =>
    act(async () => listeners.get(event)?.forEach((fn) => fn(payload)));
  return {
    app,
    connect: () => {
      app.socket.connected = true;
      return fire('connect');
    },
    disconnect: () => {
      app.socket.connected = false;
      return fire('disconnect', 'transport close');
    },
    sent,
    saves: () => sent.filter(({ event }) => event === 'answer:save'),
    /** A server event arriving on the socket. */
    serverSends: async (event: string, payload: unknown) => {
      await waitFor(() => expect(listeners.get(event)?.size).toBeGreaterThan(0));
      act(() => listeners.get(event)?.forEach((fn) => fn(payload)));
    },
  };
}

function joined(info: StudentSessionInfo = INFO) {
  saveSessionInfo(CODE, info);
  sessionStorage.setItem(`gr_st_${INFO.sessionId}`, 'student-jwt');
}

async function openExam(changes: Partial<StudentAttempt> = {}, info: StudentSessionInfo = INFO) {
  joined(info);
  const socket = fakeSocket(changes.session);
  const api = stubApi({
    [GET]: () => jsonResponse(200, attemptPayload(changes)),
    [SUBMIT]: () => jsonResponse(200, RESULT),
  });
  const view = render(<ExamScreen code={CODE} />);
  await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
  // The socket is made in an effect, which can run after the heading shows.
  await waitFor(() => expect(mocks.createSocket).toHaveBeenCalled());
  return { ...view, ...socket, api, ue: userEvent.setup() };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
/** The header's save status; the lost-connection banner has a status region of its own. */
const saveStatus = () =>
  within(screen.getByRole('banner')).getByRole('status', { hidden: true }).textContent;
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });

beforeEach(() => {
  mocks.questionCardRenders.count = 0;
  mocks.saveRefusal = null;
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

  describe('while the student is on the Start screen', () => {
    const OPEN_INFO = (closesInMs = 3_600_000): StudentSessionInfo => ({
      ...INFO,
      closesAt: new Date(Date.now() + closesInMs).toISOString(),
    });
    const ended = (reason: 'teacher' | 'window_closed') => ({
      sessionId: INFO.sessionId,
      reason,
      serverNow: Date.now(),
    });
    const closedCard = () => screen.findByRole('heading', { name: 'This exam is closed' });

    async function openStart(info: StudentSessionInfo, start: () => Response | Promise<Response>) {
      joined(info);
      const socket = fakeSocket();
      stubApi({ [GET]: () => errorResponse(404, 'NOT_FOUND'), [START]: start });
      const view = render(<ExamScreen code={CODE} />);
      await screen.findByRole('button', { name: 'Start exam' });
      await waitFor(() => expect(mocks.createSocket).toHaveBeenCalled());
      return { ...socket, ...view };
    }
    const started = () => jsonResponse(201, attemptPayload());

    it('is connected, so the teacher sees them waiting, and hands over to the exam', async () => {
      const { app } = await openStart(OPEN_INFO(), started);
      expect(mocks.createSocket).toHaveBeenCalledTimes(1);
      expect(app.close).not.toHaveBeenCalled();
      await userEvent.setup().click(button('Start exam'));
      await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
      expect(mocks.createSocket).toHaveBeenCalledTimes(2);
      expect(app.close).toHaveBeenCalledTimes(1);
    });

    it.each(['window_closed', 'teacher'] as const)(
      'shows the closed card when the session ends (%s)',
      async (reason) => {
        const { serverSends, app, container } = await openStart(OPEN_INFO(), started);
        await serverSends('session:ended', ended(reason));
        await closedCard();
        expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
        expect(app.close).toHaveBeenCalled();
        await expectAccessible(container);
      },
    );

    it('ignores the end of another session', async () => {
      const { serverSends } = await openStart(OPEN_INFO(), started);
      await serverSends('session:ended', {
        ...ended('teacher'),
        sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000ff',
      });
      expect(button('Start exam')).toBeDefined();
    });

    it('shows the closed card at the closing time, without an event', async () => {
      await openStart(OPEN_INFO(400), started);
      await closedCard();
    });

    it('lets a start that is under way win over the closing', async () => {
      let answer: (response: Response) => void = () => {};
      const { serverSends } = await openStart(
        OPEN_INFO(),
        () => new Promise<Response>((resolve) => (answer = resolve)),
      );
      await userEvent.setup().click(button('Start exam'));
      await serverSends('session:ended', ended('window_closed'));
      expect(screen.queryByRole('heading', { name: 'This exam is closed' })).toBeNull();
      await act(async () => answer(started()));
      await screen.findByRole('heading', { level: 1, name: 'Which structure is LIFO?' });
    });

    it('shows the closed card when that start fails', async () => {
      let answer: (response: Response) => void = () => {};
      const { serverSends } = await openStart(
        OPEN_INFO(),
        () => new Promise<Response>((resolve) => (answer = resolve)),
      );
      await userEvent.setup().click(button('Start exam'));
      await serverSends('session:ended', ended('window_closed'));
      await act(async () => answer(errorResponse(500, 'INTERNAL_ERROR')));
      await closedCard();
    });

    it('closes the tab when the student moved to another device', async () => {
      await openStart(OPEN_INFO(), started);
      const [, options] = mocks.createSocket.mock.calls[0] as [
        unknown,
        { onFatal: (code: string) => void },
      ];
      act(() => options.onFatal('PARTICIPANT_REPLACED'));
      expect(screen.getByRole('heading', { name: 'This tab is closed' })).toBeDefined();
    });
  });

  it('stays in the exam when the window closes: its own timer sends the last answers', async () => {
    const { serverSends } = await openExam();
    await serverSends('session:ended', {
      sessionId: INFO.sessionId,
      reason: 'window_closed',
      serverNow: Date.now(),
    });
    expect(mocks.replace).not.toHaveBeenCalled();
    await serverSends('attempt:submitted', { ...RESULT, reason: 'time_up' });
    expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
  });

  it('goes to the done screen when the teacher ends a scheduled exam early', async () => {
    const { serverSends } = await openExam();
    await serverSends('session:ended', {
      sessionId: INFO.sessionId,
      reason: 'teacher',
      serverNow: Date.now(),
    });
    expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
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
    expect(saveStatus()).toBe('Saved');
    expect(button('Mute sound').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Monitored exam · tab changes are recorded')).toBeDefined();
    await expectAccessible(container);
  });

  it('autosaves an answer: Saving…, then Saved', async () => {
    const { ue, saves } = await openExam();
    await ue.click(radio('Stack'));
    expect(saveStatus()).toBe('Saving…');

    await waitFor(() => expect(saveStatus()).toBe('Saved'));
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

  describe('when the connection is lost', () => {
    const LOST = 'Connection lost, reconnecting…';
    const DETAIL =
      'Don’t worry, your answers are saved and your timer is kept on the server. Stay on this page.';
    const RUNNING = { session: { state: 'running', pausedAt: null } } as const;
    const late = { timeout: 4_000 };

    it('shows the banner of the mockup below the header after 3 s, until it is back', async () => {
      const { container, disconnect, connect, app, ue } = await openExam();
      await disconnect();
      expect(screen.queryByText(LOST)).toBeNull();
      const title = await screen.findByText(LOST, {}, late);
      expect(screen.getByText(DETAIL)).toBeDefined();
      const isAfter = (a: Element, b: Element) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(isAfter(screen.getByRole('banner'), title)).toBe(true);
      expect(isAfter(title, screen.getByRole('main'))).toBe(true);
      await expectAccessible(container);

      // The exam goes on.
      expect(radio('Stack').disabled).toBe(false);
      await ue.click(button('Retry now'));
      expect(app.reconnectNow).toHaveBeenCalledTimes(1);
      await connect();
      expect(screen.queryByText(LOST)).toBeNull();
    });

    it('says a quiet "Reconnecting…" during a restart and tells useAnswer', async () => {
      const { serverSends, disconnect, connect } = await openExam();
      await serverSends('server:restarting', {});
      await disconnect();
      expect(screen.getByText('Reconnecting…')).toBeDefined();
      expect(saveStatus()).not.toContain('Offline');
      expect(mocks.answerOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ restarting: true }),
      );
      await connect();
      expect(screen.queryByText('Reconnecting…')).toBeNull();
      expect(mocks.answerOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ restarting: false }),
      );
    });

    it('stays reachable while the exam is submitting', async () => {
      const { ue, disconnect, app } = await openExam();
      await disconnect();
      await ue.click(button('Question 3, not answered'));
      await ue.click(button('Review and submit'));
      await ue.click(await screen.findByRole('button', { name: 'Submit exam' }));
      expect(screen.getByText('Submitting your answers…')).toBeDefined();
      await screen.findByText(LOST, {}, late);
      await ue.click(button('Retry now'));
      expect(app.reconnectNow).toHaveBeenCalledTimes(1);
    });

    it('shows over the pause overlay, where it can still be retried', async () => {
      const paused = { session: { state: 'paused', pausedAt: Date.now() } } as const;
      const { container, disconnect, app, ue } = await openExam(paused, {
        ...INFO,
        mode: 'live',
      });
      await disconnect();
      const title = await screen.findByText(LOST, {}, late);
      expect(container.querySelector('[inert]')?.contains(title)).toBe(false);
      // "Your timer is stopped" is on the overlay: the usual line would say otherwise.
      expect(screen.queryByText(DETAIL)).toBeNull();
      expect(screen.getAllByText(LOST)).toHaveLength(1);
      await ue.click(button('Retry now'));
      expect(app.reconnectNow).toHaveBeenCalledTimes(1);
      await expectAccessible(container);
    });

    it('passes the kept answers and the deadline to useAnswer, the new one after a resume', async () => {
      const { serverSends, app } = await openExam(RUNNING, { ...INFO, mode: 'live' });
      expect(mocks.answerOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ queued: {}, restarting: false, deadlineAt: expect.any(Number) }),
      );
      // The socket is made in an effect, so the first render has none yet.
      await waitFor(() =>
        expect(mocks.submitOptions).toHaveBeenLastCalledWith(
          expect.objectContaining({ socket: app, leave: expect.any(Function) }),
        ),
      );
      const endsAt = Date.now() + 900_000;
      await serverSends('session:resumed', {
        sessionId: INFO.sessionId,
        endsAt,
        serverNow: Date.now(),
      });
      expect(mocks.answerOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ deadlineAt: endsAt }),
      );
    });

    it.each([
      ['PARTICIPANT_REPLACED', 1],
      // They can join again on this device: the answers wait for that.
      ['UNAUTHENTICATED', 0],
    ])('on %s, forgets the answers on this device %i times', async (code, times) => {
      await openExam();
      const [, options] = mocks.createSocket.mock.calls[0] as [
        unknown,
        { onFatal: (code: string) => void },
      ];
      act(() => options.onFatal(code));
      expect(mocks.leave).toHaveBeenCalledTimes(times);
    });
  });

  describe('a live exam', () => {
    const LIVE_INFO: StudentSessionInfo = { ...INFO, mode: 'live', state: 'lobby' };
    const overlay = () => screen.queryByRole('dialog', { name: 'Paused by your teacher' });

    it('sends a student with no attempt yet to the waiting room, not the Start screen', async () => {
      joined(LIVE_INFO);
      fakeSocket();
      stubApi({ [GET]: () => errorResponse(404, 'NOT_FOUND') });
      render(<ExamScreen code={CODE} />);
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/lobby`));
      expect(screen.queryByRole('button', { name: 'Start exam' })).toBeNull();
    });

    describe('the late-join notice', () => {
      const LATE =
        'You joined late, so you have less time. The exam ends at the same time for everyone.';
      const timeWindow = (
        startedAt: number,
        deadlineAt: number | null,
      ): Partial<StudentAttempt> => ({
        attempt: { id: ATTEMPT_ID, status: 'in_progress', startedAt, deadlineAt, questionCount: 3 },
        session: { state: 'running', pausedAt: null },
      });

      it('tells a late joiner they have less time', async () => {
        const now = Date.now();
        // 10 of the 15 minutes: joined 5 minutes after the start.
        const { container } = await openExam(timeWindow(now, now + 600_000), LIVE_INFO);
        const notice = screen.getByText(LATE);
        expect(notice.closest('[role="status"]')).not.toBeNull();
        await expectAccessible(container);
      });

      it('says nothing to a student with the full time', async () => {
        const now = Date.now();
        await openExam(timeWindow(now, now + 900_000), LIVE_INFO);
        expect(screen.queryByText(LATE)).toBeNull();
      });

      it('says nothing for a few seconds less (joining as the exam starts)', async () => {
        const now = Date.now();
        await openExam(timeWindow(now, now + 897_000), LIVE_INFO);
        expect(screen.queryByText(LATE)).toBeNull();
      });

      it('says nothing for a scheduled exam that closes early', async () => {
        const now = Date.now();
        await openExam(timeWindow(now, now + 600_000));
        expect(screen.queryByText(LATE)).toBeNull();
      });

      it('says nothing without a deadline', async () => {
        await openExam(timeWindow(Date.now(), null), LIVE_INFO);
        expect(screen.queryByText(LATE)).toBeNull();
      });
    });

    it('shows the exam of a live session that has started', async () => {
      await openExam({ session: { state: 'running', pausedAt: null } }, LIVE_INFO);
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(overlay()).toBeNull();
    });

    it('blocks the exam behind "Paused by your teacher" and freezes the timer, then resumes', async () => {
      const { serverSends, container } = await openExam(
        { session: { state: 'running', pausedAt: null } },
        LIVE_INFO,
      );
      const now = Date.now();
      // Paused with 9 minutes left of the 10.
      await serverSends('session:paused', {
        sessionId: INFO.sessionId,
        pausedAt: now + 60_000,
        serverNow: now,
      });

      const dialog = overlay();
      expect(dialog).not.toBeNull();
      expect(dialog!.getAttribute('aria-modal')).toBe('true');
      expect(
        within(dialog!).getByText(
          'Your timer is stopped. The exam continues when your teacher resumes it.',
        ),
      ).toBeDefined();
      expect(document.activeElement).toBe(dialog);
      // The page behind can't be reached or changed.
      const page = container.querySelector('[inert]');
      expect(page?.contains(screen.getByRole('heading', { level: 1, hidden: true }))).toBe(true);
      expect(radio('Stack').disabled).toBe(true);
      expect(screen.getByRole('timer', { name: 'Time left', hidden: true }).textContent).toBe(
        '9:00',
      );
      await expectAccessible(container);

      await serverSends('session:resumed', {
        sessionId: INFO.sessionId,
        endsAt: Date.now() + 300_000,
        serverNow: Date.now(),
      });
      expect(overlay()).toBeNull();
      expect(container.querySelector('[inert]')).toBeNull();
      await waitFor(() => expect(radio('Stack').disabled).toBe(false));
      expect(screen.getByRole('timer', { name: 'Time left' }).textContent).toBe('5:00');
    });

    it('opens paused when the session was paused before a reload', async () => {
      const now = Date.now();
      await openExam(
        {
          attempt: {
            id: ATTEMPT_ID,
            status: 'in_progress',
            startedAt: now - 60_000,
            deadlineAt: now + 600_000,
            questionCount: 3,
          },
          session: { state: 'paused', pausedAt: now - 120_000 },
        },
        LIVE_INFO,
      );
      expect(overlay()).not.toBeNull();
      expect(screen.getByRole('timer', { name: 'Time left', hidden: true }).textContent).toBe(
        '12:00',
      );
    });

    it('shows the overlay when a save is refused with SESSION_PAUSED, keeping the answer', async () => {
      const { ue } = await openExam({ session: { state: 'running', pausedAt: null } }, LIVE_INFO);
      mocks.saveRefusal = { code: 'SESSION_PAUSED', message: 'Paused by your teacher.' };
      await ue.click(radio('Stack'));
      await waitFor(() => expect(overlay()).not.toBeNull());
      expect(radio('Stack').checked).toBe(true);
      expect(mocks.toast.error).not.toHaveBeenCalled();
    });

    it('goes to the done screen when the teacher ends the exam', async () => {
      const { serverSends } = await openExam(
        { session: { state: 'running', pausedAt: null } },
        LIVE_INFO,
      );
      await serverSends('session:ended', {
        sessionId: INFO.sessionId,
        reason: 'teacher',
        serverNow: Date.now(),
      });
      expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
    });

    it('goes to the done screen when the exam ends while paused', async () => {
      const { serverSends } = await openExam(
        { session: { state: 'paused', pausedAt: Date.now() } },
        LIVE_INFO,
      );
      await serverSends('session:ended', {
        sessionId: INFO.sessionId,
        reason: 'teacher',
        serverNow: Date.now(),
      });
      expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
    });

    it('ignores session events for another session', async () => {
      const { serverSends } = await openExam(
        { session: { state: 'running', pausedAt: null } },
        LIVE_INFO,
      );
      await serverSends('session:ended', {
        sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000ff',
        reason: 'teacher',
        serverNow: Date.now(),
      });
      await serverSends('session:paused', {
        sessionId: '0193b3c4-5d6e-7f80-8a9b-0000000000ff',
        pausedAt: Date.now(),
        serverNow: Date.now(),
      });
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(overlay()).toBeNull();
    });
  });
});
