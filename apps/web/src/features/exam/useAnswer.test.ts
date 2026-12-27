// @vitest-environment jsdom
import { AUTOSAVE_DEBOUNCE_MS, type StudentAttempt } from '@gradify/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AckTimeoutError, type AppSocket } from '@/lib/socket';
import type { QueuedAnswer } from './offlineQueue';
import { SETTLE_TIMEOUT_MS, useAnswer } from './useAnswer';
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

  describe('settle, before a monitoring event', () => {
    /** Whether settle() has resolved, and with what. */
    const settled = (promise: Promise<boolean>) => {
      const outcome: { value?: boolean } = {};
      void promise.then((value) => (outcome.value = value));
      return outcome;
    };

    it('resolves at once with nothing waiting', async () => {
      const { result } = await mountWatched();
      const outcome = settled(result.current.settle());
      await settle();
      expect(outcome.value).toBe(true);
    });

    it('sends waiting answers now and waits for them, without locking the input', async () => {
      const { result, saves } = await mountWatched();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      let outcome: { value?: boolean } = {};
      act(() => {
        outcome = settled(result.current.settle());
      });
      expect(saves()).toHaveLength(1);
      expect(result.current.locked).toBe(false);
      await wait(1_000);
      expect(outcome.value).toBeUndefined();
      saves()[0]?.resolve(saveAck(1));
      await settle();
      expect(outcome.value).toBe(true);
      // The debounce it replaced doesn't send again, and changes are still taken.
      await wait(5_000);
      expect(saves()).toHaveLength(1);
      act(() => result.current.save(Q1, { optionId: 'o2' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(saves()).toHaveLength(2);
    });

    it('waits at most 3 s, and the answer stays waiting', async () => {
      const { result } = await mountWatched();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      let outcome: { value?: boolean } = {};
      act(() => {
        outcome = settled(result.current.settle());
      });
      await wait(SETTLE_TIMEOUT_MS - 1);
      expect(outcome.value).toBeUndefined();
      await wait(1);
      expect(outcome.value).toBe(true);
      expect(result.current.status).toBe('saving');
    });

    it('waits for attempt:watch, which may say the exam is paused', async () => {
      const fake = fakeSocket(true);
      const { result } = mount(fake.app);
      const outcome = settled(result.current.settle());
      await wait(500);
      expect(outcome.value).toBeUndefined();
      fake.sent[0]?.resolve(watchAck('in_progress', { pausedAt: START - 1_000 }));
      await settle();
      expect(outcome.value).toBe(false);
    });

    it('says no once the exam is over', async () => {
      const { result } = await mountWatched();
      act(() => result.current.leave());
      expect(await result.current.settle()).toBe(false);
    });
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

  interface Options {
    queued?: Record<string, QueuedAnswer>;
    serverAnswers?: StudentAttempt['answers'];
    deadlineAt?: number | null;
    paused?: boolean;
    restarting?: boolean;
  }

  /** Mounts with any options and answers attempt:watch, which leaves the deadline as it is. */
  async function mountWith(initialProps: Options = {}, fake = fakeSocket(true)) {
    const clock = createServerClock();
    clock.sample(START);
    const hook = renderHook(
      ({ serverAnswers = {}, ...options }: Options) =>
        useAnswer({
          attemptId: ATTEMPT_ID,
          serverAnswers,
          socket: fake.app,
          currentQuestionId: Q1,
          clock,
          ...options,
        }),
      { initialProps },
    );
    fake.sent[0]?.resolve(watchAck('in_progress', { deadlineAt: null }));
    await settle();
    return { ...fake, ...hook, clock };
  }
  const queuedEntry = (optionId: string, clientSeq: number): QueuedAnswer => ({
    response: { optionId },
    clientSeq,
    savedAt: START,
  });
  const dropConnection = (fake: ReturnType<typeof fakeSocket>) => {
    fake.socket.connected = false;
    fake.fire('disconnect');
  };
  const connect = async (fake: ReturnType<typeof fakeSocket>) => {
    fake.socket.connected = true;
    fake.fire('connect');
    fake.sent.at(-1)?.resolve(watchAck('in_progress', { deadlineAt: null }));
    await settle();
  };
  /** Starts flush() and tells whether it has resolved. */
  const startFlush = (flush: () => Promise<void>) => {
    const flushed = vi.fn();
    act(() => void flush().then(flushed));
    return flushed;
  };

  describe('answers from the offline queue', () => {
    it('shows and sends queued answers, and counts on from their clientSeq', async () => {
      const { result, saves } = await mountWith({
        queued: { [Q1]: queuedEntry('o3', 12), [Q2]: queuedEntry('o1', 4) },
        serverAnswers: {
          [Q1]: { response: { optionId: 'o1' }, clientSeq: 2 },
          // Already saved: only its ack was lost.
          [Q2]: { response: { optionId: 'o1' }, clientSeq: 4 },
        },
      });
      expect(result.current.answers[Q1]).toEqual({ optionId: 'o3' });
      expect(result.current.status).toBe('saving');
      expect(saves().map(({ payload }) => [payload.questionId, payload.clientSeq])).toEqual([
        [Q1, 12],
      ]);
      act(() => result.current.save(Q3, { text: 'x' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(saves()[1]?.payload.clientSeq).toBe(13);
    });

    it('takes the higher clientSeq of the queue and the tab', async () => {
      sessionStorage.setItem(
        `gr_pa_${ATTEMPT_ID}`,
        JSON.stringify({ [Q1]: queuedEntry('o1', 5), [Q2]: queuedEntry('o1', 6) }),
      );
      const { result } = await mountWith({
        queued: { [Q1]: queuedEntry('o2', 7), [Q2]: queuedEntry('o2', 3) },
      });
      expect(result.current.answers).toMatchObject({
        [Q1]: { optionId: 'o2' },
        [Q2]: { optionId: 'o1' },
      });
    });

    it('gives way to a newer save from another tab, but the next edit here wins', async () => {
      const { result, saves } = await mountWith({ queued: { [Q1]: queuedEntry('o3', 5) } });
      saves()[0]?.resolve(saveAck(8, true));
      await settle();
      await wait(5_000);
      expect(saves()).toHaveLength(1);
      expect(result.current.status).toBe('saved');
      act(() => result.current.save(Q1, { optionId: 'o4' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(saves()[1]?.payload.clientSeq).toBe(9);
    });
  });

  describe('pacing', () => {
    it('sends 30 waiting answers in clientSeq order, at most 10 a second and 20 in 5 s', async () => {
      const questionId = (n: number) => `0193b3c4-5d6e-7f80-8a9b-${String(n).padStart(12, '0')}`;
      const queued = Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [questionId(100 - i), queuedEntry('o1', i + 1)]),
      );
      const { result, saves } = await mountWith({ queued });
      // Submitting must not let them out any faster.
      act(() => result.current.freeze());
      const times: number[] = [];
      for (let ms = 0; ms <= 8_000; ms += 10) {
        for (const save of saves().slice(times.length)) {
          times.push(ms);
          save.resolve(saveAck(save.payload.clientSeq ?? 0));
        }
        await wait(10);
      }

      expect(saves().map(({ payload }) => payload.clientSeq)).toEqual(
        Array.from({ length: 30 }, (_, i) => i + 1),
      );
      for (const from of times) {
        const within = (ms: number) => times.filter((t) => t >= from && t < from + ms).length;
        expect(within(1_000)).toBeLessThanOrEqual(10);
        expect(within(5_000)).toBeLessThanOrEqual(20);
      }
      expect(result.current.status).toBe('saved');
    });

    it('sends nothing twice while its ack is on the way', async () => {
      const { result, saves } = await mountWith();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      act(() => result.current.freeze());
      await wait(3_000);
      expect(saves()).toHaveLength(1);
    });
  });

  describe('lost acks while still connected', () => {
    it('sends the answer again by itself, with the time of both tries', async () => {
      const { result, saves } = await mountWith();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(AUTOSAVE_DEBOUNCE_MS);
      expect(saves()[0]?.payload.timeSpentMs).toBe(AUTOSAVE_DEBOUNCE_MS);
      saves()[0]?.reject(new AckTimeoutError('answer:save'));
      await settle();
      await wait(1_999);
      expect(saves()).toHaveLength(1);
      await wait(1);
      expect(saves()).toHaveLength(2);
      expect(saves()[1]?.payload).toMatchObject({
        clientSeq: 1,
        timeSpentMs: AUTOSAVE_DEBOUNCE_MS + 2_000,
      });
      saves()[1]?.resolve(saveAck(1));
      await settle();
      expect(result.current.status).toBe('saved');
    });

    it('asks attempt:watch again before it replays anything', async () => {
      const fake = fakeSocket(false);
      const { result } = await mountWith({ queued: { [Q1]: queuedEntry('o1', 1) } }, fake);
      fake.socket.connected = true;
      fake.fire('connect');
      fake.sent[0]?.reject(new AckTimeoutError('attempt:watch'));
      await settle();
      expect(result.current.status).toBe('offline');
      await wait(2_000);
      expect(fake.sent.map(({ event }) => event)).toEqual(['attempt:watch', 'attempt:watch']);
      fake.sent[1]?.resolve(watchAck());
      await settle();
      expect(fake.saves()).toHaveLength(1);
      expect(result.current.status).toBe('saving');
    });

    it('replays when attempt:watch is refused', async () => {
      const fake = fakeSocket(false);
      await mountWith({ queued: { [Q1]: queuedEntry('o1', 1) } }, fake);
      fake.socket.connected = true;
      fake.fire('connect');
      fake.sent[0]?.resolve({ ok: false, error: { code: 'RATE_LIMITED', message: 'Slow down.' } });
      await settle();
      expect(fake.saves()).toHaveLength(1);
    });
  });

  describe('status', () => {
    it('is Saved before the first connection, then Offline on a drop with nothing waiting', async () => {
      const fake = fakeSocket(false);
      const { result } = await mountWith({}, fake);
      expect(result.current.status).toBe('saved');
      await connect(fake);
      expect(result.current.status).toBe('saved');
      dropConnection(fake);
      expect(result.current.status).toBe('offline');
      await connect(fake);
      expect(result.current.status).toBe('saved');
    });

    it('is never Offline while the server restarts', async () => {
      const fake = fakeSocket(true);
      const { result, rerender } = await mountWith({}, fake);
      rerender({ restarting: true });
      dropConnection(fake);
      expect(result.current.status).toBe('saved');
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      expect(result.current.status).toBe('saving');
      rerender({ restarting: false });
      expect(result.current.status).toBe('offline');
    });
  });

  describe('flush', () => {
    it('waits past 3 s while there is time left, until the answers are saved', async () => {
      const fake = fakeSocket(true);
      const { result, saves } = await mountWith({ deadlineAt: START + 600_000 }, fake);
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      dropConnection(fake);
      const flushed = startFlush(result.current.flush);
      await wait(60_000);
      expect(flushed).not.toHaveBeenCalled();
      await connect(fake);
      expect(saves()).toHaveLength(1);
      saves()[0]?.resolve(saveAck(1));
      await settle();
      expect(flushed).toHaveBeenCalled();
    });

    it('waits without a limit when there is no deadline', async () => {
      const { result } = await mountWith();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      const flushed = startFlush(result.current.flush);
      await wait(600_000);
      expect(flushed).not.toHaveBeenCalled();
    });

    it.each([
      ['at zero', 10_000, 3_000],
      ['before the deadline', 9_000, 4_000],
      ['after the deadline', 12_000, 3_000],
    ])('called %s, gives up 3 s after it at the earliest', async (_name, calledAt, waits) => {
      const { result } = await mountWith({ deadlineAt: START + 10_000 });
      await wait(calledAt - 500);
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      await wait(500);
      const flushed = startFlush(result.current.flush);
      await wait(waits - 1);
      expect(flushed).not.toHaveBeenCalled();
      await wait(1);
      expect(flushed).toHaveBeenCalled();
    });

    it('goes by the server clock, not the device clock', async () => {
      const { result, clock } = await mountWith({ deadlineAt: START + 10_000 });
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      const flushed = startFlush(result.current.flush);
      // The device runs 5 s behind the server.
      act(() => {
        for (let i = 0; i < 3; i += 1) clock.sample(Date.now() + 5_000);
      });
      await wait(7_999);
      expect(flushed).not.toHaveBeenCalled();
      await wait(1);
      expect(flushed).toHaveBeenCalled();
    });

    it('is held by a pause, and a resume gives it the new deadline', async () => {
      const { result, rerender, saves } = await mountWith({ deadlineAt: START + 10_000 });
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      const flushed = startFlush(result.current.flush);
      saves()[0]?.resolve({ ok: false, error: { code: 'SESSION_PAUSED', message: 'Paused.' } });
      await settle();
      rerender({ deadlineAt: START + 10_000, paused: true });
      await wait(60_000);
      expect(flushed).not.toHaveBeenCalled();
      expect(saves()).toHaveLength(1);

      // 10 s were left when it paused.
      rerender({ deadlineAt: START + 70_000, paused: false });
      expect(saves()).toHaveLength(2);
      await wait(12_999);
      expect(flushed).not.toHaveBeenCalled();
      await wait(1);
      expect(flushed).toHaveBeenCalled();
    });

    it('resolves on a final refusal', async () => {
      const { result, saves } = await mountWith({ deadlineAt: START + 600_000 });
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      const flushed = startFlush(result.current.flush);
      saves()[0]?.resolve({ ok: false, error: { code: 'DEADLINE_PASSED', message: 'Late.' } });
      await settle();
      expect(flushed).toHaveBeenCalled();
    });
  });

  describe('leave', () => {
    it('marks waiting answers as dropped, forgets them and sends nothing more', async () => {
      const fake = fakeSocket(true);
      const { result, saves } = await mountWith({}, fake);
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      act(() => result.current.leave());
      act(() => result.current.leave());
      expect(sessionStorage.getItem(`gr_dr_${ATTEMPT_ID}`)).toBe('true');
      expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toBe('{}');
      dropConnection(fake);
      await connect(fake);
      await wait(5_000);
      expect(saves()).toHaveLength(0);
    });

    it("marks nothing in a tab that was replaced ('own'): a reload can take the exam back", async () => {
      const { result } = await mountWith();
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      act(() => result.current.leave('own'));
      expect(sessionStorage.getItem(`gr_dr_${ATTEMPT_ID}`)).toBeNull();
      expect(sessionStorage.getItem(`gr_pa_${ATTEMPT_ID}`)).toBe('{}');
    });

    it('marks nothing when every answer was saved', async () => {
      const { result } = await mountWith();
      act(() => result.current.leave());
      expect(sessionStorage.getItem(`gr_dr_${ATTEMPT_ID}`)).toBeNull();
    });

    it('does not let a waiting submit go ahead', async () => {
      const { result } = await mountWith({ deadlineAt: START + 1_000 });
      act(() => result.current.save(Q1, { optionId: 'o1' }));
      const flushed = startFlush(result.current.flush);
      act(() => result.current.leave());
      await wait(10_000);
      expect(flushed).not.toHaveBeenCalled();
    });
  });
});
