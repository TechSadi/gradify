// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSocket } from '@/lib/socket';
import { clearQueue, loadQueue } from './offlineQueue';
import { useAnswer } from './useAnswer';
import { createServerClock } from './useServerClock';

// useAnswer with a real IndexedDB (fake-indexeddb), so with real timers.

const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const Q1 = '0193b3c4-5d6e-7f80-8a9b-0000000000b1';
const Q2 = '0193b3c4-5d6e-7f80-8a9b-0000000000b2';

interface Save {
  questionId: string;
  response: unknown;
  clientSeq: number;
}

/** A connected socket that saves everything, once `hold` lets it. */
function savingSocket(hold: Promise<void> = Promise.resolve()) {
  const saves: Save[] = [];
  const app = {
    socket: { connected: true, on: vi.fn(), off: vi.fn() },
    emitWithAck: async (event: string, payload: Save) => {
      const serverNow = Date.now();
      if (event === 'attempt:watch') {
        return { ok: true, data: { status: 'in_progress', deadlineAt: null, serverNow } };
      }
      saves.push(payload);
      await hold;
      const { clientSeq } = payload;
      return { ok: true, data: { savedAt: serverNow, clientSeq, stale: false } };
    },
  };
  return { app: app as unknown as AppSocket, saves };
}

/** Opens the exam in a new tab: IndexedDB is shared, sessionStorage is not. */
async function openTab(socket: AppSocket | null) {
  sessionStorage.clear();
  const queued = await loadQueue(ATTEMPT_ID);
  return renderHook(() =>
    useAnswer({
      attemptId: ATTEMPT_ID,
      serverAnswers: {},
      queued,
      socket,
      currentQuestionId: Q1,
      clock: createServerClock(),
    }),
  );
}

afterEach(async () => {
  await clearQueue(ATTEMPT_ID);
  sessionStorage.clear();
});

describe('useAnswer with the offline queue', () => {
  it('brings back answers given offline in a closed tab, sends them and forgets them', async () => {
    const first = await openTab(null);
    act(() => first.result.current.save(Q1, { optionId: 'o1' }));
    act(() => first.result.current.save(Q2, { value: true }));
    act(() => first.result.current.save(Q1, { optionId: 'o2' }));
    await waitFor(async () =>
      expect(await loadQueue(ATTEMPT_ID)).toMatchObject({
        [Q1]: { response: { optionId: 'o2' }, clientSeq: 3 },
        [Q2]: { response: { value: true }, clientSeq: 2 },
      }),
    );
    first.unmount();

    const { app, saves } = savingSocket();
    const second = await openTab(app);
    expect(second.result.current.answers).toEqual({
      [Q1]: { optionId: 'o2' },
      [Q2]: { value: true },
    });
    await waitFor(() => expect(second.result.current.status).toBe('saved'));
    expect(saves.map(({ questionId, clientSeq }) => [questionId, clientSeq])).toEqual([
      [Q2, 2],
      [Q1, 3],
    ]);
    await waitFor(async () => expect(await loadQueue(ATTEMPT_ID)).toEqual({}));
  });

  it("keeps another tab's newer edit when this tab's save is acknowledged", async () => {
    let release = () => {};
    const { app, saves } = savingSocket(new Promise((resolve) => (release = resolve)));
    const one = await openTab(app);
    act(() => one.result.current.save(Q1, { optionId: 'o1' }));
    await waitFor(() => expect(saves).toHaveLength(1));

    const two = await openTab(null);
    act(() => two.result.current.save(Q1, { optionId: 'o2' }));
    const newer = { [Q1]: { response: { optionId: 'o2' }, clientSeq: 2 } };
    await waitFor(async () => expect(await loadQueue(ATTEMPT_ID)).toMatchObject(newer));

    await act(async () => release());
    await waitFor(() => expect(one.result.current.status).toBe('saved'));
    expect(await loadQueue(ATTEMPT_ID)).toMatchObject(newer);
  });

  it('empties the queue on leave', async () => {
    const { result } = await openTab(null);
    act(() => result.current.save(Q1, { optionId: 'o1' }));
    act(() => result.current.leave());
    // In order: the write of the save came first.
    expect(await loadQueue(ATTEMPT_ID)).toEqual({});
  });

  it("forgets only its own answers when another tab carries on ('own')", async () => {
    const older = await openTab(null);
    act(() => older.result.current.save(Q1, { optionId: 'o1' }));
    const newer = await openTab(null);
    act(() => newer.result.current.save(Q2, { value: true }));

    act(() => older.result.current.leave('own'));

    await waitFor(async () => {
      const queue = await loadQueue(ATTEMPT_ID);
      expect(Object.keys(queue)).toEqual([Q2]);
    });
  });
});
