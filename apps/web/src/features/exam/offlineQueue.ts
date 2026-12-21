import { type AnswerResponse, answerResponseSchema } from '@gradify/shared';
import { createStore, promisifyRequest, type UseStore } from 'idb-keyval';
import { z } from 'zod';

// The offline queue (docs/ARCHITECTURE.md, Autosave): the latest unsaved response of each
// question, in IndexedDB, so a closed tab or browser loses nothing. The exam tab also keeps its
// answers in memory and sessionStorage, so when IndexedDB is blocked, missing or stuck these
// functions just do nothing: they never reject, and never take longer than GIVE_UP_MS.

export interface QueuedAnswer {
  response: AnswerResponse;
  clientSeq: number;
  /** When it was put here, by this device's clock. For pruning only. */
  savedAt: number;
}

const queuedAnswerSchema = z.object({
  response: answerResponseSchema,
  clientSeq: z.int().positive(),
  savedAt: z.number(),
});

export const QUEUE_DB = 'exam-answers';
const QUEUE_STORE = 'queue';
/** Longer than this and the exam goes on without IndexedDB. */
const GIVE_UP_MS = 1_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;

const keyOf = (attemptId: string, questionId: string) => `${attemptId}:${questionId}`;
/** Every key of the attempt: ';' is the character after ':'. */
const rangeOf = (attemptId: string) => IDBKeyRange.bound(`${attemptId}:`, `${attemptId};`);

let current: UseStore | null = null;

/** One transaction. Transactions run in the order of the calls, so writes to a key do too. */
async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const store = (current ??= createStore(QUEUE_DB, QUEUE_STORE));
  try {
    return await store(mode, work);
  } catch {
    // Safari can lose the connection under a running page: open it again, once.
    if (current === store) current = null;
    current ??= createStore(QUEUE_DB, QUEUE_STORE);
    return current(mode, work);
  }
}

/** `work`'s result, or `fallback` when it fails or takes too long. */
function guarded<T>(work: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), GIVE_UP_MS);
    work
      .catch(() => fallback)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      });
  });
}

const sameResponse = (a: AnswerResponse, b: AnswerResponse) => {
  // Parsed, so a text stored with spaces around it matches its trimmed copy.
  const [one, two] = [answerResponseSchema.safeParse(a), answerResponseSchema.safeParse(b)];
  return one.success && two.success && JSON.stringify(one.data) === JSON.stringify(two.data);
};

/** The attempt's waiting answers by question id. {} when there are none or they can't be read. */
export function loadQueue(attemptId: string): Promise<Record<string, QueuedAnswer>> {
  return guarded(
    run('readonly', async (store) => {
      const range = rangeOf(attemptId);
      const [keys, values] = await Promise.all([
        promisifyRequest(store.getAllKeys(range)),
        promisifyRequest<unknown[]>(store.getAll(range)),
      ]);
      const queue: Record<string, QueuedAnswer> = {};
      keys.forEach((key, index) => {
        const entry = queuedAnswerSchema.safeParse(values[index]);
        if (entry.success) queue[String(key).slice(attemptId.length + 1)] = entry.data;
      });
      return queue;
    }),
    {},
  );
}

/** Keeps `entry` as the question's latest answer. */
export function putAnswer(
  attemptId: string,
  questionId: string,
  entry: QueuedAnswer,
): Promise<void> {
  const { response, clientSeq, savedAt } = entry;
  return guarded(
    run('readwrite', (store) => {
      store.put({ response, clientSeq, savedAt }, keyOf(attemptId, questionId));
      return promisifyRequest(store.transaction);
    }),
    undefined,
  );
}

/**
 * Removes the question's answer if it is still this one. Read and deleted in one transaction, so
 * one tab's ack can't delete a newer edit from another tab.
 */
export function removeAnswer(
  attemptId: string,
  questionId: string,
  entry: Pick<QueuedAnswer, 'response' | 'clientSeq'>,
): Promise<void> {
  return guarded(
    run('readwrite', (store) => {
      const key = keyOf(attemptId, questionId);
      const read: IDBRequest<unknown> = store.get(key);
      read.onsuccess = () => {
        const stored = queuedAnswerSchema.safeParse(read.result);
        if (
          stored.success &&
          stored.data.clientSeq === entry.clientSeq &&
          sameResponse(stored.data.response, entry.response)
        ) {
          store.delete(key);
        }
      };
      return promisifyRequest(store.transaction);
    }),
    undefined,
  );
}

/** Forgets every waiting answer of the attempt. */
export function clearQueue(attemptId: string): Promise<void> {
  return guarded(
    run('readwrite', (store) => {
      store.delete(rangeOf(attemptId));
      return promisifyRequest(store.transaction);
    }),
    undefined,
  );
}

/** Deletes what is older than 7 days or unreadable, whichever attempt it belongs to. */
export function pruneQueue(now: number): Promise<void> {
  return guarded(
    run('readwrite', (store) => {
      const cursors = store.openCursor();
      cursors.onsuccess = () => {
        const cursor = cursors.result;
        if (!cursor) return;
        const entry = queuedAnswerSchema.safeParse(cursor.value);
        if (!entry.success || entry.data.savedAt < now - MAX_AGE_MS) cursor.delete();
        cursor.continue();
      };
      return promisifyRequest(store.transaction);
    }),
    undefined,
  );
}
