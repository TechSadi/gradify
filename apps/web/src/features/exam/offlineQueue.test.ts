import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createStore, set } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueuedAnswer } from './offlineQueue';

const A1 = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const A2 = '0193b3c4-5d6e-7f80-8a9b-0000000000d2';
const Q1 = '0193b3c4-5d6e-7f80-8a9b-0000000000b1';
const Q2 = '0193b3c4-5d6e-7f80-8a9b-0000000000b2';
const DAY = 24 * 60 * 60 * 1_000;
const NOW = 1_765_000_000_000;

const entry = (optionId: string, clientSeq: number, savedAt = NOW): QueuedAnswer => ({
  response: { optionId },
  clientSeq,
  savedAt,
});

/** A fresh copy of the module: another tab, or the same one after a reload. */
const newTab = async () => {
  vi.resetModules();
  return import('./offlineQueue');
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('offlineQueue', () => {
  it('keeps the latest response per question, also for a new tab', async () => {
    const tab = await newTab();
    // Not awaited: writes to one key must land in the order they were made.
    void tab.putAnswer(A1, Q1, entry('o1', 1));
    void tab.putAnswer(A1, Q2, entry('o2', 2));
    void tab.putAnswer(A1, Q1, entry('o3', 3));
    void tab.putAnswer(A2, Q1, entry('o4', 1));
    await tab.putAnswer(A1, Q1, entry('o5', 4));

    const reopened = await newTab();
    expect(await reopened.loadQueue(A1)).toEqual({ [Q1]: entry('o5', 4), [Q2]: entry('o2', 2) });
  });

  it('removes an answer only while it is still the one that was saved', async () => {
    const one = await newTab();
    const two = await newTab();
    await one.putAnswer(A1, Q1, entry('o1', 5));
    await two.putAnswer(A1, Q1, entry('o2', 6));
    await one.removeAnswer(A1, Q1, entry('o1', 5));
    expect(await one.loadQueue(A1)).toEqual({ [Q1]: entry('o2', 6) });
    // Each tab counts on its own, so two tabs can use one number for different answers.
    await one.removeAnswer(A1, Q1, entry('o1', 6));
    expect(await one.loadQueue(A1)).toEqual({ [Q1]: entry('o2', 6) });
    await one.removeAnswer(A1, Q1, entry('o2', 6, NOW + 1));
    expect(await two.loadQueue(A1)).toEqual({});
  });

  it('removes a text answer stored with spaces around it', async () => {
    const tab = await newTab();
    await tab.putAnswer(A1, Q1, { response: { text: ' log n ' }, clientSeq: 1, savedAt: NOW });
    const loaded = (await tab.loadQueue(A1))[Q1]!;
    expect(loaded.response).toEqual({ text: 'log n' });
    await tab.removeAnswer(A1, Q1, loaded);
    expect(await tab.loadQueue(A1)).toEqual({});
  });

  it('clears one attempt and leaves the others', async () => {
    const tab = await newTab();
    await tab.putAnswer(A1, Q1, entry('o1', 1));
    await tab.putAnswer(A2, Q1, entry('o2', 1));
    await tab.clearQueue(A1);
    expect(await tab.loadQueue(A1)).toEqual({});
    expect(await tab.loadQueue(A2)).toEqual({ [Q1]: entry('o2', 1) });
  });

  it('ignores entries that are not in the expected shape, and prunes them and old ones', async () => {
    const tab = await newTab();
    await tab.putAnswer(A1, Q1, entry('o1', 1, NOW - 7 * DAY - 1));
    await tab.putAnswer(A2, Q1, entry('o1', 1, NOW - 7 * DAY));
    const raw = createStore(tab.QUEUE_DB, 'queue');
    await set(`${A1}:${Q2}`, { response: { hacked: true }, clientSeq: 1, savedAt: NOW }, raw);
    expect(Object.keys(await tab.loadQueue(A1))).toEqual([Q1]);

    await tab.pruneQueue(NOW);
    expect(await tab.loadQueue(A1)).toEqual({});
    expect(Object.keys(await tab.loadQueue(A2))).toEqual([Q1]);
    const keys = await raw('readonly', (store) => {
      const request = store.getAllKeys();
      return new Promise((resolve) => (request.onsuccess = () => resolve(request.result)));
    });
    expect(keys).toEqual([`${A2}:${Q1}`]);
  });

  it('opens the database again after losing the connection', async () => {
    const tab = await newTab();
    const open = vi.spyOn(indexedDB, 'open');
    await tab.putAnswer(A1, Q1, entry('o1', 1));
    const request = open.mock.results[0]?.value as IDBOpenDBRequest;
    request.result.close();
    await tab.putAnswer(A1, Q1, entry('o2', 2));
    expect(await tab.loadQueue(A1)).toEqual({ [Q1]: entry('o2', 2) });
  });

  it.each([
    ['missing', () => undefined],
    [
      'blocked',
      () => ({
        open: () => {
          throw new DOMException('blocked', 'SecurityError');
        },
      }),
    ],
  ])('works without IndexedDB when it is %s', async (_name, stub) => {
    vi.stubGlobal('indexedDB', stub());
    const tab = await newTab();
    await expect(tab.putAnswer(A1, Q1, entry('o1', 1))).resolves.toBeUndefined();
    await expect(tab.removeAnswer(A1, Q1, entry('o1', 1))).resolves.toBeUndefined();
    await expect(tab.clearQueue(A1)).resolves.toBeUndefined();
    await expect(tab.pruneQueue(NOW)).resolves.toBeUndefined();
    await expect(tab.loadQueue(A1)).resolves.toEqual({});
  });

  it('gives up after a second when IndexedDB never answers', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('indexedDB', { open: () => ({}) });
    const tab = await newTab();
    const loaded = vi.fn();
    const put = vi.fn();
    void tab.loadQueue(A1).then(loaded);
    void tab.putAnswer(A1, Q1, entry('o1', 1)).then(put);
    await vi.advanceTimersByTimeAsync(999);
    expect(loaded).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(loaded).toHaveBeenCalledWith({});
    expect(put).toHaveBeenCalled();
  });
});
