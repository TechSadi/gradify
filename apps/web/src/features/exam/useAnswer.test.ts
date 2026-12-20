// @vitest-environment jsdom
import { AUTOSAVE_DEBOUNCE_MS, type StudentAttempt } from '@gradify/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AckTimeoutError, type AppSocket } from '@/lib/socket';
import { useAnswer } from './useAnswer';
import { createServerClock } from './useServerClock';

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const START = 1_765_000_000_000;
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const Q1 = '0193b3c4-5d6e-7f80-8a9b-0000000000b1';
const Q2 = '0193b3c4-5d6e-7f80-8a9b-0000000000b2';
const Q3 = '0193b3c4-5d6e-7f80-8a9b-0000000000b3';

/** What the tests read from an emitted payload. */
type Payload = Partial<{
  attemptId: string;
  questionId: string;
  response: unknown;
  clientSeq: number;
  timeSpentMs: number;
}>;

type Sent = {
  event: string;
  payload: Payload;
  resolve: (ack: unknown) => void;
  reject: (error: unknown) => void;
};

/** A stand-in for lib/socket's AppSocket: records emits, lets the test fire events and acks. */
function fakeSocket(connected = true) {
  const listeners = new Map<string, Set<() => void>>();
  const sent: Sent[] = [];
  const socket = {
    connected,
    on: (event: string, fn: () => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(fn));
    },
    off: (event: string, fn: () => void) => listeners.get(event)?.delete(fn),
  };
  const app = {
    socket,
    emitWithAck: vi.fn(
      (event: string, payload: Payload) =>
        new Promise((resolve, reject) => sent.push({ event, payload, resolve, reject })),
    ),
    close: vi.fn(),
  };
  const saves = () => sent.filter(({ event }) => event === 'answer:save');
  return {
    app: app as unknown as AppSocket,
    socket,
    sent,
    saves,
    fire: (event: string) => act(() => listeners.get(event)?.forEach((fn) => fn())),
  };
}

const watchAck = (status = 'in_progress', changes: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    status,
    deadlineAt: START + 600_000,
    serverNow: START,
    sessionState: 'open',
    pausedAt: null,
    ...changes,
  },
});
const saveAck = (clientSeq: number, stale = false) => ({
  ok: true,
  data: { savedAt: START, clientSeq, stale },
});

/** Lets acks and the code after them run. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function mount(
  app: AppSocket | null,
  serverAnswers: StudentAttempt['answers'] = {},
  currentQuestionId: string = Q1,
) {
  return renderHook(
    ({ socket, current }) =>
      useAnswer({
        attemptId: ATTEMPT_ID,
        serverAnswers,
        socket,
        currentQuestionId: current,
        clock: createServerClock(),
      }),
    { initialProps: { socket: app, current: currentQuestionId } },
  );
}

/** Mounts connected and answers the attempt:watch sent on connect. */
async function mountWatched(serverAnswers: StudentAttempt['answers'] = {}) {
  const fake = fakeSocket(true);
  const hook = mount(fake.app, serverAnswers);
  expect(fake.sent[0]).toMatchObject({
    event: 'attempt:watch',
    payload: { attemptId: ATTEMPT_ID },
  });
  fake.sent[0]?.resolve(watchAck());
  await settle();
  return { ...fake, ...hook };
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe('useAnswer', () => {
  it('shows server answers, Saved, and watches the attempt on connect', async () => {
    const { result } = await mountWatched({ [Q1]: { response: { optionId: 'o2' }, clientSeq: 3 } });
    expect(result.current.answers[Q1]).toEqual({ optionId: 'o2' });
    expect(result.current.status).toBe('saved');
    expect(result.current.locked).toBe(false);
  });

  it('saves 400 ms after the last change, coalescing quick edits', async () => {
    const { result, saves } = await mountWatched();

    act(() => result.current.save(Q3, { text: 'l' }));
    expect(result.current.answers[Q3]).toEqual({ text: 'l' });
    expect(result.current.status).toBe('saving');
    await wait(300);
    act(() => result.current.save(Q3, { text: 'lo' }));
    await wait(300);
    act(() => result.current.save(Q3, { text: 'log n' }));
    await wait(AUTOSAVE_DEBOUNCE_MS - 1);
    expect(saves()).toHaveLength(0);
    await wait(1);

    expect(saves()).toHaveLength(1);
    expect(saves()[0]?.payload).toMatchObject({
      attemptId: ATTEMPT_ID,
      questionId: Q3,
      response: { text: 'log n' },
    });
    expect(result.current.status).toBe('saving');
    saves()[0]?.resolve(saveAck(saves()[0]?.payload.clientSeq ?? 0));
    await settle();
    expect(result.current.status).toBe('saved');
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toBe('{}');
  });

  it('debounces each question on its own', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(200);
    act(() => result.current.save(Q2, { value: true }));
    await wait(200);
    expect(saves().map(({ payload }) => payload.questionId)).toEqual([Q1]);
    await wait(200);
    expect(saves().map(({ payload }) => payload.questionId)).toEqual([Q1, Q2]);
  });

  it('increases clientSeq from the highest one the server has, and keeps it in the tab', async () => {
    const { result, saves } = await mountWatched({
      [Q1]: { response: { optionId: 'o2' }, clientSeq: 7 },
      [Q2]: { response: { value: false }, clientSeq: 4 },
    });
    act(() => result.current.save(Q1, { optionId: 'o3' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    act(() => result.current.save(Q2, { value: true }));
    await wait(AUTOSAVE_DEBOUNCE_MS);

    expect(saves().map(({ payload }) => payload.clientSeq)).toEqual([8, 9]);
    expect(sessionStorage.getItem(`gr_cs_${ATTEMPT_ID}`)).toBe('9');
  });

  it('sends the time spent on the question since its last save', async () => {
    const { result, saves } = await mountWatched();
    await wait(5_000);
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(saves()[0]?.payload.timeSpentMs).toBe(5_000 + AUTOSAVE_DEBOUNCE_MS);
  });

  it('keeps an unsent change through a refresh, then sends it', async () => {
    const first = await mountWatched({ [Q1]: { response: { optionId: 'o1' }, clientSeq: 2 } });
    act(() => first.result.current.save(Q1, { optionId: 'o3' }));
    // Refreshed inside the 400 ms window: nothing was sent.
    first.unmount();
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(first.saves()).toHaveLength(0);

    // The server still has the old answer.
    const second = await mountWatched({ [Q1]: { response: { optionId: 'o1' }, clientSeq: 2 } });
    expect(second.result.current.answers[Q1]).toEqual({ optionId: 'o3' });
    expect(second.result.current.status).toBe('saving');
    await wait(100);
    expect(second.saves()[0]?.payload).toMatchObject({
      questionId: Q1,
      response: { optionId: 'o3' },
      clientSeq: 3,
    });
  });

  it('drops a kept change the server already has', async () => {
    const first = await mountWatched();
    act(() => first.result.current.save(Q1, { optionId: 'o3' }));
    first.unmount();

    // Another tab saved something newer.
    const second = await mountWatched({ [Q1]: { response: { optionId: 'o2' }, clientSeq: 9 } });
    expect(second.result.current.answers[Q1]).toEqual({ optionId: 'o2' });
    expect(second.result.current.status).toBe('saved');
  });

  it('is offline while disconnected, then replays in clientSeq order after attempt:watch', async () => {
    const fake = fakeSocket(false);
    const { result } = mount(fake.app);
    expect(fake.sent).toHaveLength(0);

    act(() => result.current.save(Q2, { value: true }));
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    act(() => result.current.save(Q2, { value: false }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(fake.saves()).toHaveLength(0);
    expect(result.current.status).toBe('offline');

    fake.socket.connected = true;
    fake.fire('connect');
    expect(fake.sent.map(({ event }) => event)).toEqual(['attempt:watch']);
    fake.sent[0]?.resolve(watchAck());
    await settle();
    await wait(500);

    // Q1 (seq 2) before Q2 (seq 3, its latest).
    expect(fake.saves().map(({ payload }) => [payload.questionId, payload.clientSeq])).toEqual([
      [Q1, 2],
      [Q2, 3],
    ]);
    expect(fake.saves()[1]?.payload.response).toEqual({ value: false });
    expect(result.current.status).toBe('saving');
    fake.saves()[0]?.resolve(saveAck(2));
    fake.saves()[1]?.resolve(saveAck(3));
    await settle();
    expect(result.current.status).toBe('saved');
  });

  it('keeps the answer and shows offline when the ack times out', async () => {
    const { result, saves, socket, fire, sent } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    saves()[0]?.reject(new AckTimeoutError('answer:save'));
    await settle();
    expect(result.current.status).toBe('offline');
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toContain('o1');

    socket.connected = false;
    fire('disconnect');
    socket.connected = true;
    fire('connect');
    sent.at(-1)?.resolve(watchAck());
    await settle();
    await wait(100);
    expect(saves()).toHaveLength(2);
    expect(saves()[1]?.payload).toMatchObject({ questionId: Q1, clientSeq: 1 });
  });

  it('keeps a newer change when an older ack arrives', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    act(() => result.current.save(Q1, { optionId: 'o2' }));
    saves()[0]?.resolve(saveAck(1));
    await settle();
    expect(result.current.status).toBe('saving');
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toContain('o2');
  });

  it('re-sends with a clientSeq above the stored one when another tab saved a newer one', async () => {
    const { result, saves } = await mountWatched({
      [Q1]: { response: { optionId: 'o1' }, clientSeq: 11 },
    });
    act(() => result.current.save(Q1, { optionId: 'o3' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(saves()[0]?.payload.clientSeq).toBe(12);

    // Another tab stored seq 50 for this question: the server kept its answer.
    saves()[0]?.resolve(saveAck(50, true));
    await settle();
    expect(result.current.status).toBe('saving');
    expect(result.current.answers[Q1]).toEqual({ optionId: 'o3' });
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toContain('o3');

    await wait(0);
    expect(saves()).toHaveLength(2);
    expect(saves()[1]?.payload).toMatchObject({
      questionId: Q1,
      response: { optionId: 'o3' },
      clientSeq: 51,
    });
    expect(sessionStorage.getItem(`gr_cs_${ATTEMPT_ID}`)).toBe('51');
    expect(result.current.status).toBe('saving');

    saves()[1]?.resolve(saveAck(51));
    await settle();
    await wait(1_000);
    expect(result.current.status).toBe('saved');
    expect(saves()).toHaveLength(2);
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toBe('{}');
  });

  it('drops a stale replay the server already has (same seq)', async () => {
    const { result, saves, socket, fire, sent } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    // The save reached the server but its ack was lost.
    saves()[0]?.reject(new AckTimeoutError('answer:save'));
    await settle();

    socket.connected = false;
    fire('disconnect');
    socket.connected = true;
    fire('connect');
    sent.at(-1)?.resolve(watchAck());
    await settle();
    await wait(100);
    expect(saves()).toHaveLength(2);
    saves()[1]?.resolve(saveAck(1, true));
    await settle();
    await wait(1_000);

    expect(result.current.status).toBe('saved');
    expect(saves()).toHaveLength(2);
    expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toBe('{}');
  });

  it('the next edit after a stale ack uses a clientSeq above the server one', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    saves()[0]?.resolve(saveAck(50, true));
    await settle();
    await wait(0);
    saves()[1]?.resolve(saveAck(51));
    await settle();

    act(() => result.current.save(Q2, { value: true }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(saves()[2]?.payload).toMatchObject({ questionId: Q2, clientSeq: 52 });
  });

  it('raises the tab counter to the clientSeq of any ok ack', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    act(() => result.current.save(Q1, { optionId: 'o2' }));
    // The older save comes back stale against seq 30, while the newer one (seq 2) still waits.
    saves()[0]?.resolve(saveAck(30, true));
    await settle();
    await wait(0);
    expect(saves()[1]?.payload).toMatchObject({
      questionId: Q1,
      response: { optionId: 'o2' },
      clientSeq: 31,
    });
    saves()[1]?.resolve(saveAck(31));
    await settle();
    await wait(1_000);
    expect(saves()).toHaveLength(2);
    expect(result.current.status).toBe('saved');
  });

  it.each(['DEADLINE_PASSED', 'ATTEMPT_SUBMITTED'])(
    'locks the answers and shows an error toast on %s',
    async (code) => {
      const { result, saves } = await mountWatched();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      saves()[0]?.resolve({ ok: false, error: { code, message: `Message for ${code}` } });
      await settle();

      expect(result.current.locked).toBe(true);
      expect(toast.error).toHaveBeenCalledWith(`Message for ${code}`);
      act(() => result.current.save(Q2, { value: true }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(result.current.answers[Q2]).toBeUndefined();
      expect(saves()).toHaveLength(1);
    },
  );

  it('locks when attempt:watch says the attempt was submitted', async () => {
    const fake = fakeSocket(true);
    const { result } = mount(fake.app);
    fake.sent[0]?.resolve(watchAck('submitted'));
    await settle();
    expect(result.current.locked).toBe(true);
  });

  it('freeze sends what is waiting straight away, then takes no more changes', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    act(() => result.current.freeze());
    await settle();
    expect(saves()).toHaveLength(1);
    expect(result.current.locked).toBe(true);
    act(() => result.current.save(Q2, { value: true }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    expect(saves()).toHaveLength(1);
  });

  it('flush resolves once the waiting answers are acknowledged', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    let flushed = false;
    act(() => {
      void result.current.flush().then(() => {
        flushed = true;
      });
    });
    await settle();
    expect(saves()).toHaveLength(1);
    expect(flushed).toBe(false);
    saves()[0]?.resolve(saveAck(1));
    await settle();
    expect(flushed).toBe(true);
  });

  it('flush gives up waiting after the timeout', async () => {
    const { result, saves } = await mountWatched();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    let flushed = false;
    act(() => {
      void result.current.flush(3_000).then(() => {
        flushed = true;
      });
    });
    await wait(2_999);
    expect(saves()).toHaveLength(1);
    expect(flushed).toBe(false);
    await wait(1);
    expect(flushed).toBe(true);
  });

  it('flush resolves at once with nothing waiting', async () => {
    const { result } = await mountWatched();
    await act(() => result.current.flush());
    expect(result.current.locked).toBe(true);
  });

  it('marks waiting answers as dropped when time ran out, and reports the finalize', async () => {
    const fake = fakeSocket(true);
    const onFinalized = vi.fn();
    const { result } = renderHook(() =>
      useAnswer({
        attemptId: ATTEMPT_ID,
        serverAnswers: {},
        socket: fake.app,
        currentQuestionId: Q1,
        onFinalized,
        clock: createServerClock(),
      }),
    );
    fake.sent[0]?.resolve(watchAck());
    await settle();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    fake.saves()[0]?.resolve({
      ok: false,
      error: { code: 'DEADLINE_PASSED', message: 'Time is up.' },
    });
    await settle();
    expect(onFinalized).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(`gr_dr_${ATTEMPT_ID}`)).toBe('true');
  });

  it('reports a finalize seen on attempt:watch, without marking a drop when nothing waits', async () => {
    const fake = fakeSocket(true);
    const onFinalized = vi.fn();
    renderHook(() =>
      useAnswer({
        attemptId: ATTEMPT_ID,
        serverAnswers: {},
        socket: fake.app,
        currentQuestionId: Q1,
        onFinalized,
        clock: createServerClock(),
      }),
    );
    fake.sent[0]?.resolve(watchAck('submitted'));
    await settle();
    expect(onFinalized).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(`gr_dr_${ATTEMPT_ID}`)).toBeNull();
  });

  it('does not report a finalize for a paused session', async () => {
    const fake = fakeSocket(true);
    const onFinalized = vi.fn();
    const { result } = renderHook(() =>
      useAnswer({
        attemptId: ATTEMPT_ID,
        serverAnswers: {},
        socket: fake.app,
        currentQuestionId: Q1,
        onFinalized,
        clock: createServerClock(),
      }),
    );
    fake.sent[0]?.resolve(watchAck());
    await settle();
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    await wait(AUTOSAVE_DEBOUNCE_MS);
    fake.saves()[0]?.resolve({ ok: false, error: { code: 'SESSION_PAUSED', message: 'Paused.' } });
    await settle();
    expect(onFinalized).not.toHaveBeenCalled();
  });

  describe('while the teacher has paused the session', () => {
    function mountPausable(fake = fakeSocket(true)) {
      const onPaused = vi.fn();
      const onWatch = vi.fn();
      const hook = renderHook(
        ({ paused }) =>
          useAnswer({
            attemptId: ATTEMPT_ID,
            serverAnswers: {},
            socket: fake.app,
            currentQuestionId: Q1,
            paused,
            onPaused,
            onWatch,
            clock: createServerClock(),
          }),
        { initialProps: { paused: false } },
      );
      return { ...fake, ...hook, onPaused, onWatch };
    }

    it('keeps an answer refused with SESSION_PAUSED and sends it again on resume', async () => {
      const { result, saves, sent, rerender, onPaused } = mountPausable();
      sent[0]?.resolve(watchAck());
      await settle();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      saves()[0]?.resolve({ ok: false, error: { code: 'SESSION_PAUSED', message: 'Paused.' } });
      await settle();

      // Not lost and not a permanent lock: paused, with the answer still waiting.
      expect(onPaused).toHaveBeenCalledTimes(1);
      expect(result.current.locked).toBe(true);
      expect(result.current.answers[Q1]).toEqual({ optionId: 'o1' });
      expect(result.current.status).not.toBe('saved');
      expect(toast.error).not.toHaveBeenCalled();
      expect(JSON.parse(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`) ?? '{}')).toHaveProperty(Q1);

      rerender({ paused: true });
      await wait(5_000);
      expect(saves()).toHaveLength(1);

      rerender({ paused: false });
      await settle();
      expect(result.current.locked).toBe(false);
      await wait(100);
      expect(saves()).toHaveLength(2);
      expect(saves()[1]?.payload).toMatchObject({
        questionId: Q1,
        response: { optionId: 'o1' },
        clientSeq: 1,
      });
      saves()[1]?.resolve(saveAck(1));
      await settle();
      expect(result.current.status).toBe('saved');
    });

    it('takes no changes and sends nothing while paused, then takes them again', async () => {
      const { result, saves, sent, rerender } = mountPausable();
      sent[0]?.resolve(watchAck());
      await settle();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      rerender({ paused: true });
      expect(result.current.locked).toBe(true);
      await wait(AUTOSAVE_DEBOUNCE_MS * 2);
      // The waiting answer stays waiting; a new one is not taken.
      expect(saves()).toHaveLength(0);
      act(() => result.current.save(Q2, { value: true }));
      expect(result.current.answers[Q2]).toBeUndefined();

      rerender({ paused: false });
      await wait(100);
      expect(saves().map(({ payload }) => payload.questionId)).toEqual([Q1]);
      act(() => result.current.save(Q2, { value: true }));
      expect(result.current.answers[Q2]).toEqual({ value: true });
    });

    it('reports what attempt:watch says, and replays nothing while the session is paused', async () => {
      const fake = fakeSocket(false);
      const { result, sent, saves, onWatch, fire, socket } = mountPausable(fake);
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(saves()).toHaveLength(0);

      socket.connected = true;
      fire('connect');
      sent[0]?.resolve(
        watchAck('in_progress', { sessionState: 'paused', pausedAt: START - 1_000 }),
      );
      await settle();
      expect(onWatch).toHaveBeenCalledWith(
        expect.objectContaining({ pausedAt: START - 1_000, deadlineAt: START + 600_000 }),
      );
      await wait(1_000);
      expect(saves()).toHaveLength(0);
    });
  });
});
