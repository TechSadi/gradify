// @vitest-environment jsdom
import {
  type MonitoringLevel,
  type StudentAttempt,
  type StudentSessionInfo,
  toStudentQuestion,
} from '@gradify/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStudentTokens, saveSessionInfo } from '@/features/join/studentApi';
import { expectAccessible } from '@/test/axe';
import { BLANK, errorResponse, jsonResponse, MCQ, TRUE_FALSE } from '@/test/fixtures';
import { fakeFullscreen, fakePresence } from '@/test/page';
import { stubApi } from '@/test/render';
import { ExamScreen } from './ExamScreen';

// Browser monitoring on the exam page (step 6.1): what each level does, and Strict's full screen.
vi.setConfig({ testTimeout: 15_000 });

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
vi.mock('@/lib/sound', () => ({
  unlock: vi.fn(),
  unlockOnFirstGesture: () => () => {},
  playOneMinute: vi.fn(),
  isMuted: () => false,
  setMuted: vi.fn(),
  subscribeMuted: () => () => {},
}));

const CODE = '482913';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const GET = 'GET /api/student/attempt';
const START = 'POST /api/student/attempt/start';
const SUBMIT = 'POST /api/student/attempt/submit';
const RESULT = { attemptId: ATTEMPT_ID, reason: 'student', score: 2, maxScore: 3, percent: 67 };
const QUESTION = 'Which structure is LIFO?';

const infoOf = (monitoring: MonitoringLevel, mode: 'live' | 'scheduled'): StudentSessionInfo => ({
  sessionId: SESSION_ID,
  joinCode: CODE,
  mode,
  state: mode === 'live' ? 'running' : 'open',
  examTitle: 'Data Structures — Quiz 3',
  teacherName: 'Dr. A. Ndiaye',
  questionCount: 3,
  timeLimitSec: 600,
  opensAt: null,
  closesAt: null,
  instructions: null,
  monitoring,
});

function attemptOf(monitoring: MonitoringLevel, leftMs = 600_000): StudentAttempt {
  const now = Date.now();
  return {
    attempt: {
      id: ATTEMPT_ID,
      status: 'in_progress',
      startedAt: now,
      deadlineAt: now + leftMs,
      questionCount: 3,
    },
    questions: [MCQ, TRUE_FALSE, BLANK].map((one, index) => toStudentQuestion(one, index + 1)),
    answers: {},
    flags: [],
    serverNow: now,
    monitoring,
    instructions: null,
    session: { state: 'running', pausedAt: null },
  };
}

interface Payload {
  type?: string;
  clientSeq?: number;
}
function fakeSocket() {
  const sent: { event: string; payload: Payload }[] = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const app = {
    socket: {
      connected: true,
      on: (event: string, fn: (payload: unknown) => void) => {
        listeners.set(event, (listeners.get(event) ?? new Set()).add(fn));
      },
      off: (event: string, fn: (payload: unknown) => void) => listeners.get(event)?.delete(fn),
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
    emitWithAck: async (event: string, payload: Payload) => {
      sent.push({ event, payload });
      const serverNow = Date.now();
      const data = {
        'attempt:watch': { status: 'in_progress', deadlineAt: null, serverNow, pausedAt: null },
        'answer:save': { savedAt: serverNow, clientSeq: payload.clientSeq, stale: false },
        'integrity:event': { violationCount: 1, autoSubmitted: false },
      }[event] ?? { serverNow };
      return { ok: true, data };
    },
  };
  mocks.createSocket.mockReturnValue(app);
  return {
    app,
    sent,
    events: () =>
      sent.filter(({ event }) => event === 'integrity:event').map(({ payload }) => payload.type),
    fire: (event: string, payload?: unknown) =>
      act(async () => listeners.get(event)?.forEach((fn) => fn(payload))),
  };
}

async function openExam(
  level: MonitoringLevel,
  { mode = 'live', leftMs }: { mode?: 'live' | 'scheduled'; leftMs?: number } = {},
) {
  saveSessionInfo(CODE, infoOf(level, mode));
  sessionStorage.setItem(`gr_st_${SESSION_ID}`, 'student-jwt');
  const socket = fakeSocket();
  const api = stubApi({
    [GET]: () => jsonResponse(200, attemptOf(level, leftMs)),
    [SUBMIT]: () => jsonResponse(200, RESULT),
  });
  const view = render(<ExamScreen code={CODE} />);
  await screen.findByRole('heading', { level: 1, name: QUESTION, hidden: true });
  await waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
  return { ...view, ...socket, api, ue: userEvent.setup() };
}

const FIRST = 'This exam runs in full screen';
const LEFT = 'Return to full screen to continue';
const UNAVAILABLE = 'This browser can’t show the exam in full screen. You can continue without it.';
const overlay = (name: string) => screen.queryByRole('dialog', { name });
const button = (name: string) => screen.getByRole('button', { name });
const inert = (container: HTMLElement) => container.querySelector('[inert]');

let page: ReturnType<typeof fakePresence>;
let full: ReturnType<typeof fakeFullscreen> | null = null;
beforeEach(() => {
  page = fakePresence();
});
afterEach(() => {
  full?.remove();
  full = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.clear();
  clearStudentTokens();
});

describe('ExamScreen monitoring', () => {
  it('Off: no notice, nothing blocked, nothing sent', async () => {
    full = fakeFullscreen();
    const { events, container } = await openExam('off');
    expect(screen.queryByText(/Monitored exam/)).toBeNull();
    page.hide();
    page.show();
    expect(fireEvent.copy(screen.getByText(QUESTION))).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(events()).toEqual([]);
    expect(inert(container)).toBeNull();
    expect(full.request).not.toHaveBeenCalled();
  });

  it('Standard: reports leaving, blocks a paste into the answer box, asks for no full screen', async () => {
    full = fakeFullscreen();
    const { events, ue, container } = await openExam('standard');
    expect(inert(container)).toBeNull();
    page.hide();
    await waitFor(() => expect(events()).toEqual(['tab_hidden']));
    page.show();
    await waitFor(() => expect(events()).toHaveLength(2));
    await ue.click(button('Question 3, not answered'));
    expect(fireEvent.paste(screen.getByRole('textbox', { name: 'Your answer' }))).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      'Copy and paste are turned off in this exam.',
      expect.anything(),
    );
    await waitFor(() => expect(events()).toContain('paste_blocked'));
  });

  it('sends the waiting answer before the event', async () => {
    const { sent, ue } = await openExam('standard');
    await ue.click(screen.getByRole('radio', { name: 'Stack' }));
    page.hide();
    await waitFor(() => expect(sent.at(-1)?.event).toBe('integrity:event'));
    expect(sent.map(({ event }) => event).filter((event) => event !== 'clock:ping')).toEqual([
      'attempt:watch',
      'answer:save',
      'integrity:event',
    ]);
  });

  it('Strict: waits for full screen, blocks the exam after leaving it, then goes on', async () => {
    full = fakeFullscreen();
    const { container, events, ue } = await openExam('strict');
    const first = overlay(FIRST);
    expect(document.activeElement).toBe(first);
    expect(inert(container)?.contains(screen.getByText(QUESTION))).toBe(true);
    await expectAccessible(container);
    await ue.keyboard('n');
    expect(screen.getByText('Question 1 of 3 · Multiple choice')).toBeDefined();

    await ue.click(button('Go full screen'));
    expect(overlay(FIRST)).toBeNull();
    expect(inert(container)).toBeNull();
    expect(full.request).toHaveBeenCalledTimes(1);
    expect(events()).toEqual([]);

    await ue.click(button('Question 3, not answered'));
    await ue.click(button('Review and submit'));
    await screen.findByRole('dialog', { name: 'Submit your exam?' });
    full.leave();
    expect(overlay(LEFT)).not.toBeNull();
    expect(screen.getByText('Your timer is still running.')).toBeDefined();
    expect(overlay('Submit your exam?')).toBeNull();
    await expectAccessible(container);
    await waitFor(() => expect(events()).toEqual(['fullscreen_exit']), { timeout: 3_000 });

    await ue.click(button('Return to full screen'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(events()).toEqual(['fullscreen_exit', 'fullscreen_exit']));
  });

  it('Strict: goes full screen inside the Start click', async () => {
    full = fakeFullscreen();
    saveSessionInfo(CODE, infoOf('strict', 'scheduled'));
    sessionStorage.setItem(`gr_st_${SESSION_ID}`, 'student-jwt');
    const { events } = fakeSocket();
    stubApi({
      [GET]: () => errorResponse(404, 'NOT_FOUND'),
      [START]: () => jsonResponse(201, attemptOf('strict')),
    });
    const { unmount } = render(<ExamScreen code={CODE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start exam' }));
    // Synchronously: the browser forgets the click after a wait.
    expect(full.request).toHaveBeenCalledTimes(1);
    await screen.findByRole('heading', { level: 1, name: QUESTION });
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();
    expect(full.isOn()).toBe(false);
    expect(events()).toEqual([]);
  });

  it('Strict: leaves full screen when the start fails', async () => {
    full = fakeFullscreen();
    saveSessionInfo(CODE, infoOf('strict', 'scheduled'));
    sessionStorage.setItem(`gr_st_${SESSION_ID}`, 'student-jwt');
    fakeSocket();
    stubApi({
      [GET]: () => errorResponse(404, 'NOT_FOUND'),
      [START]: () => errorResponse(429, 'RATE_LIMITED', 'Too many requests. Try again soon.'),
    });
    render(<ExamScreen code={CODE} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start exam' }));
    expect(full.isOn()).toBe(true);
    await screen.findByRole('alert');
    await waitFor(() => expect(full?.isOn()).toBe(false));
  });

  it('Strict without the API: says so once and lets the student go on', async () => {
    const { container, events } = await openExam('strict');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(inert(container)).toBeNull();
    expect(screen.getByText(UNAVAILABLE)).toBeDefined();
    await waitFor(() => expect(events()).toEqual(['fullscreen_unsupported']));
    await expectAccessible(container);
  });

  it('Strict, refused after the tap: lets the student go on', async () => {
    full = fakeFullscreen('refuse');
    const { container, events, ue } = await openExam('strict');
    await ue.click(button('Go full screen'));
    expect(await screen.findByText(UNAVAILABLE)).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(inert(container)).toBeNull();
    await waitFor(() => expect(events()).toEqual(['fullscreen_unsupported']));
  });

  it('Strict: the pause wins over the overlay, and leaving during it is not recorded', async () => {
    full = fakeFullscreen();
    const { events, ue, fire } = await openExam('strict');
    await ue.click(button('Go full screen'));
    const now = Date.now();
    await fire('session:paused', { sessionId: SESSION_ID, pausedAt: now, serverNow: now });
    full.leave();
    page.hide();
    page.show();
    expect(overlay('Paused by your teacher')).not.toBeNull();
    expect(overlay(LEFT)).toBeNull();
    await fire('session:resumed', {
      sessionId: SESSION_ID,
      endsAt: Date.now() + 300_000,
      serverNow: Date.now(),
    });
    expect(overlay(LEFT)).not.toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_200)));
    expect(events()).toEqual([]);
  });

  it('Strict: keeps the lost-connection banner reachable over the overlay', async () => {
    full = fakeFullscreen();
    const { app, fire, container, ue } = await openExam('strict');
    app.socket.connected = false;
    await fire('disconnect', 'transport close');
    const lost = await screen.findByText('Connection lost, reconnecting…', {}, { timeout: 4_000 });
    expect(inert(container)?.contains(lost)).toBe(false);
    await ue.click(button('Retry now'));
    expect(app.reconnectNow).toHaveBeenCalledTimes(1);
  });

  it('Strict: submits at zero behind the overlay', async () => {
    full = fakeFullscreen();
    const { api } = await openExam('strict', { leftMs: 1_200 });
    expect(overlay(FIRST)).not.toBeNull();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`), {
      timeout: 5_000,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.sent.map(({ route }) => route)).toContain(SUBMIT);
  });

  it('Strict: leaves full screen when the exam is submitted, without recording it', async () => {
    full = fakeFullscreen();
    const { events, ue, fire } = await openExam('strict');
    await ue.click(button('Go full screen'));
    await fire('attempt:submitted', { ...RESULT, reason: 'violations' });
    expect(mocks.replace).toHaveBeenCalledWith(`/exam/${CODE}/done`);
    expect(full.isOn()).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    page.hide();
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_200)));
    expect(events()).toEqual([]);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('gr_ie_'))).toEqual([]);
  });
});
