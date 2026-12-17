import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SaveConflict, SaveQueue, type SaveState } from './saveQueue';

const DELAY = 800;
const GONE = new Error('gone');

/** Each save waits until the test settles it. */
function setUp() {
  const sent: { key: string; done: () => void; fail: (error?: Error) => void }[] = [];
  const states: SaveState[] = [];
  const onConflict = vi.fn();
  const queue = new SaveQueue({
    save: (key) =>
      new Promise<void>((resolve, reject) => {
        sent.push({ key, done: resolve, fail: (error = new Error('offline')) => reject(error) });
      }),
    isConflict: (_key, error) => error === GONE,
    onConflict,
    onState: (state) => states.push(state),
    debounceMs: DELAY,
  });
  const keys = () => sent.map(({ key }) => key);
  return { queue, sent, keys, states, onConflict };
}

const pause = () => vi.advanceTimersByTimeAsync(DELAY);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('SaveQueue', () => {
  it('saves once, after a pause', async () => {
    const { queue, sent, keys, states } = setUp();
    queue.edit('a');
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    queue.edit('a');
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(keys()).toEqual([]);
    expect(states).toEqual(['saving']);

    await pause();
    expect(keys()).toEqual(['a']);
    sent[0]?.done();
    await settle();
    expect(states).toEqual(['saving', 'saved']);
  });

  it('sends one request at a time, so an older save never lands last', async () => {
    const { queue, sent, keys, states } = setUp();
    queue.edit('a');
    await pause();
    queue.edit('a');
    await pause();
    expect(keys()).toEqual(['a']);

    sent[0]?.done();
    await settle();
    expect(keys()).toEqual(['a', 'a']);
    expect(states).toEqual(['saving']);
    sent[1]?.done();
    await settle();
    expect(states.at(-1)).toBe('saved');
  });

  it('keeps a failed change until the next edit or flush, without retrying on a timer', async () => {
    const { queue, sent, keys, states } = setUp();
    queue.edit('a');
    queue.edit('b');
    await pause();
    sent[0]?.fail();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(keys()).toEqual(['a']);
    expect(states.at(-1)).toBe('failed');

    void queue.flush();
    await settle();
    expect(states.at(-1)).toBe('saving');
    sent[1]?.done();
    await settle();
    sent[2]?.done();
    await settle();
    expect(keys().slice(1).sort()).toEqual(['a', 'b']);
    expect(states.at(-1)).toBe('saved');
  });

  it('saves the changes before it runs a task', async () => {
    const { queue, sent, keys } = setUp();
    const task = vi.fn(async () => 'done');
    queue.edit('a');
    const result = queue.run(task);
    await settle();
    expect(keys()).toEqual(['a']);
    expect(task).not.toHaveBeenCalled();

    sent[0]?.done();
    await expect(result).resolves.toBe('done');
  });

  it('does not run a task when the changes before it can’t be saved', async () => {
    const { queue, sent, states } = setUp();
    const task = vi.fn(async () => undefined);
    queue.edit('a');
    const result = queue.run(task);
    const failure = expect(result).rejects.toThrow('offline');
    await settle();
    sent[0]?.fail();
    await failure;
    expect(task).not.toHaveBeenCalled();
    expect(states.at(-1)).toBe('failed');
  });

  it('is saved again after a task fails', async () => {
    const { queue, states } = setUp();
    await expect(queue.run(() => Promise.reject(new Error('full')))).rejects.toThrow('full');
    expect(states).toEqual(['saving', 'saved']);
  });

  it('drops a conflicting change, saves the others and reports it once', async () => {
    const { queue, sent, keys, states, onConflict } = setUp();
    queue.edit('a');
    queue.edit('b');
    const result = queue.run(async () => undefined);
    const failure = expect(result).rejects.toBeInstanceOf(SaveConflict);
    await settle();
    sent[0]?.fail(GONE);
    await settle();
    sent[1]?.done();
    await failure;
    expect(keys()).toEqual(['a', 'b']);
    expect(onConflict).toHaveBeenCalledOnce();
    expect(states.at(-1)).toBe('saved');
  });

  it('sends every change at once when the page goes away, even during a save', async () => {
    const { queue, keys } = setUp();
    queue.edit('a');
    await pause();
    queue.edit('a');
    queue.edit('b');
    queue.sendNow();
    // Synchronously: nothing runs after this in a closing page.
    expect(keys()).toEqual(['a', 'a', 'b']);
    await pause();
    expect(keys()).toHaveLength(3);
  });

  it('forgets a change that no longer matters', async () => {
    const { queue, keys, states } = setUp();
    queue.edit('a');
    queue.forget('a');
    await pause();
    expect(keys()).toEqual([]);
    expect(states).toEqual(['saving', 'saved']);
  });
});
