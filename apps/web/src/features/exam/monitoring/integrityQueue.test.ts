// @vitest-environment jsdom
import { INTEGRITY_RATE_LIMIT } from '@gradify/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AckTimeoutError, type AppSocket } from '@/lib/socket';
import { IntegrityQueue, MAX_QUEUED_EVENTS } from './integrityQueue';

const START = 1_765_000_000_000;
const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const OTHER_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d2';

interface Sent {
  payload: { type: string; at: number; durationMs?: number };
  resolve: (ack: unknown) => void;
  reject: (error: unknown) => void;
}

function fakeSocket(connected = true) {
  const listeners = new Map<string, Set<() => void>>();
  const sent: Sent[] = [];
  const socket = {
    connected,
    on: (event: string, fn: () => void) =>
      listeners.set(event, (listeners.get(event) ?? new Set()).add(fn)),
    off: (event: string, fn: () => void) => listeners.get(event)?.delete(fn),
  };
  const app = {
    socket,
    emitWithAck: (event: string, payload: Sent['payload']) => {
      expect(event).toBe('integrity:event');
      return new Promise((resolve, reject) => sent.push({ payload, resolve, reject }));
    },
  } as unknown as AppSocket;
  const fire = (event: 'connect' | 'disconnect') => {
    socket.connected = event === 'connect';
    listeners.get(event)?.forEach((fn) => fn());
  };
  return { app, sent, fire };
}

const OK = { ok: true, data: { violationCount: 1, autoSubmitted: false } };
const refused = (code: string) => ({ ok: false, error: { code, message: 'No.' } });
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const stored = () => Object.keys(localStorage).filter((key) => key.startsWith('gr_ie_'));

const settle = vi.fn(async () => true);
const onFinalized = vi.fn();
const queues: IntegrityQueue[] = [];
function open(connected = true) {
  const fake = fakeSocket(connected);
  const queue = new IntegrityQueue(ATTEMPT_ID, settle, onFinalized);
  queues.push(queue);
  const detach = queue.attach(fake.app);
  return { ...fake, queue, detach };
}

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  settle.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  for (const queue of queues.splice(0)) queue.stop('own');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe('IntegrityQueue', () => {
  it('sends an event without waiting for a timer, and forgets it once acknowledged', async () => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    // Written at once: the page may be closing.
    expect(stored()).toHaveLength(1);
    // Only microtasks: a hidden page's timers are throttled.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(sent.map(({ payload }) => payload)).toEqual([
      { attemptId: ATTEMPT_ID, type: 'tab_hidden', at: START },
    ]);
    sent[0]!.resolve(OK);
    await wait();
    expect(stored()).toHaveLength(0);
  });

  it('sends the duration later with the same type and time', async () => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    sent[0]!.resolve(OK);
    await wait();
    queue.finish('tab_hidden', START, 4_000);
    await wait();
    expect(sent[1]!.payload).toEqual({
      attemptId: ATTEMPT_ID,
      type: 'tab_hidden',
      at: START,
      durationMs: 4_000,
    });
    sent[1]!.resolve(OK);
    await wait();
    expect(stored()).toHaveLength(0);
  });

  it('sends the duration too when it arrives while the event is on its way', async () => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    queue.finish('tab_hidden', START, 900);
    sent[0]!.resolve(OK);
    await wait();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.payload.durationMs).toBe(900);
  });

  it('sends one event when the duration is known before the first send', async () => {
    const { queue, sent, fire } = open(false);
    queue.record('tab_hidden', START);
    queue.finish('tab_hidden', START, 4_000);
    await wait(20_000);
    expect(sent).toHaveLength(0);
    fire('connect');
    await wait();
    sent[0]!.resolve(OK);
    await wait();
    expect(sent.map(({ payload }) => payload.durationMs)).toEqual([4_000]);
  });

  it('clamps the duration to a whole number in range', async () => {
    const { queue, sent } = open(false);
    queue.record('tab_hidden', START);
    queue.finish('tab_hidden', START, -5);
    queue.record('window_blur', START);
    queue.finish('window_blur', START, 1e12);
    queue.record('fullscreen_exit', START);
    queue.finish('fullscreen_exit', START, 10.6);
    expect(sent).toHaveLength(0);
    const durations = stored().map((key) => JSON.parse(localStorage.getItem(key)!).durationMs);
    expect(durations.sort((a, b) => a - b)).toEqual([0, 11, 86_400_000]);
  });

  it('holds events while held, and sends them after', async () => {
    const { queue, sent } = open();
    queue.setHeld(true);
    queue.record('tab_hidden', START);
    await wait(30_000);
    expect(sent).toHaveLength(0);
    queue.setHeld(false);
    await wait();
    expect(sent).toHaveLength(1);
  });

  it('waits for the answers first, and holds when they say the exam is paused', async () => {
    let answersSaved: (go: boolean) => void = () => {};
    settle.mockImplementationOnce(() => new Promise((resolve) => (answersSaved = resolve)));
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait(1_000);
    expect(sent).toHaveLength(0);
    queue.setHeld(true);
    answersSaved(false);
    await wait(10_000);
    expect(sent).toHaveLength(0);
    queue.setHeld(false);
    await wait();
    expect(sent).toHaveLength(1);
  });

  it('sends again after a lost ack, and after the connection is back', async () => {
    const { queue, sent, fire } = open();
    queue.record('tab_hidden', START);
    await wait();
    sent[0]!.reject(new AckTimeoutError('integrity:event'));
    await wait(1_999);
    expect(sent).toHaveLength(1);
    await wait(1);
    expect(sent).toHaveLength(2);
    fire('disconnect');
    await wait(5_000);
    fire('connect');
    await wait();
    expect(sent).toHaveLength(3);
    expect(sent[2]!.payload).toEqual(sent[0]!.payload);
    // The timeout of the send before the drop changes nothing.
    sent[1]!.reject(new AckTimeoutError('integrity:event'));
    await wait(5_000);
    expect(sent).toHaveLength(3);
  });

  it.each(['RATE_LIMITED', 'INTERNAL_ERROR'])('sends again after %s', async (code) => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    sent[0]!.resolve(refused(code));
    await wait(2_000);
    expect(sent).toHaveLength(2);
    expect(stored()).toHaveLength(1);
  });

  it.each([
    ['ignored', { ok: true, data: { ignored: true } }],
    ['NOT_FOUND', refused('NOT_FOUND')],
    ['VALIDATION_ERROR', refused('VALIDATION_ERROR')],
  ])('drops an event answered %s, its duration too', async (_, ack) => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    sent[0]!.resolve(ack);
    await wait();
    expect(stored()).toHaveLength(0);
    // Sent, it would be counted as a new one.
    queue.finish('tab_hidden', START, 4_000);
    await wait(10_000);
    expect(sent).toHaveLength(1);
    expect(onFinalized).not.toHaveBeenCalled();
  });

  it.each([
    ['ATTEMPT_SUBMITTED', refused('ATTEMPT_SUBMITTED')],
    ['autoSubmitted', { ok: true, data: { violationCount: 3, autoSubmitted: true } }],
  ])('says the exam is over on %s', async (_, ack) => {
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    sent[0]!.resolve(ack);
    await wait();
    expect(onFinalized).toHaveBeenCalledTimes(1);
    expect(stored()).toHaveLength(0);
  });

  it('stays under the rate limit', async () => {
    const { queue, sent } = open(false);
    const { app } = { app: fakeSocket() };
    const { max, windowMs } = INTEGRITY_RATE_LIMIT;
    for (let i = 0; i < max + 5; i += 1) queue.record('copy_blocked', START + i * 1_000);
    queue.attach(app.app);
    const answerAll = async () => {
      for (let i = 0; i < 40; i += 1) {
        app.sent.forEach(({ resolve }) => resolve(OK));
        await wait();
      }
    };
    await answerAll();
    expect(sent).toHaveLength(0);
    expect(app.sent).toHaveLength(max);
    await wait(windowMs);
    await answerAll();
    expect(app.sent).toHaveLength(max);
    await wait(500);
    await answerAll();
    expect(app.sent).toHaveLength(max + 5);
  });

  it('keeps what a closed tab left, in order, and nothing old, broken or from elsewhere', async () => {
    open(false).queue.record('window_blur', START - 1_000);
    open(false).queue.record('tab_hidden', START - 5_000);
    const week = 7 * 86_400_000;
    const old = { attemptId: OTHER_ID, type: 'tab_hidden', at: START - week - 1 };
    localStorage.setItem(`gr_ie_${OTHER_ID}_tab_hidden_${old.at}`, JSON.stringify(old));
    const recent = { ...old, at: START - 1 };
    const kept = `gr_ie_${OTHER_ID}_tab_hidden_${recent.at}`;
    localStorage.setItem(kept, JSON.stringify(recent));
    localStorage.setItem(`gr_ie_${ATTEMPT_ID}_broken`, '{"type":');
    localStorage.setItem(`gr_ie_${ATTEMPT_ID}_wrong`, '{"type":"nope"}');
    localStorage.setItem('gr_mute', 'true');

    const { sent } = open();
    await wait();
    sent[0]!.resolve(OK);
    await wait();
    sent[1]!.resolve(OK);
    await wait();
    expect(sent.map(({ payload }) => payload.type)).toEqual(['tab_hidden', 'window_blur']);
    expect(stored()).toEqual([kept]);
    expect(localStorage.getItem('gr_mute')).toBe('true');
  });

  it('does not lose the events of another tab', () => {
    const [one, two] = [open(false), open(false)];
    one.queue.record('tab_hidden', START);
    two.queue.record('window_blur', START + 1);
    one.queue.record('copy_blocked', START + 2);
    expect(stored()).toHaveLength(3);
    // A replaced tab forgets its own only.
    one.queue.stop('own');
    expect(stored()).toEqual([`gr_ie_${ATTEMPT_ID}_window_blur_${START + 1}`]);
    two.queue.stop('attempt');
    expect(stored()).toHaveLength(0);
  });

  it('is bounded, and gives up blocked copies before violations', () => {
    const { queue } = open(false);
    queue.record('tab_hidden', START);
    for (let i = 0; i < MAX_QUEUED_EVENTS + 10; i += 1) queue.record('copy_blocked', START + i);
    expect(stored()).toHaveLength(MAX_QUEUED_EVENTS);
    expect(localStorage.getItem(`gr_ie_${ATTEMPT_ID}_tab_hidden_${START}`)).not.toBeNull();
  });

  it('works from memory when storage is blocked', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const { queue, sent } = open();
    queue.record('tab_hidden', START);
    await wait();
    expect(sent).toHaveLength(1);
    sent[0]!.resolve(OK);
    await wait();
    queue.stop('attempt');
  });

  it('sends nothing once stopped', async () => {
    const { queue, sent } = open(false);
    queue.record('tab_hidden', START);
    queue.stop('attempt');
    queue.record('tab_hidden', START + 5_000);
    queue.finish('tab_hidden', START, 5_000);
    queue.attach(fakeSocket().app);
    await wait(20_000);
    expect(sent).toHaveLength(0);
    expect(stored()).toHaveLength(0);
  });
});
