import { type UserDTO, userSchema } from '@gradify/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import { getSession, updateUser } from '@/lib/auth/session';

export type NotificationKey = 'notifyResultsReady' | 'notifyImportFinished';

interface Choice {
  value: boolean;
}

interface Saves {
  /** Whose choices these are. */
  userId: string | null;
  /** The latest choice per switch that isn't saved yet. */
  unsaved: Partial<Record<NotificationKey, Choice>>;
  failed: boolean;
}

const NONE: Saves = { userId: null, unsaved: {}, failed: false };

// Module state, not component state: changing tab or page removes the switches, but saves that
// are still waiting must go out and show again on the way back.
let saves: Saves = NONE;
let queue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function update(next: Saves): void {
  saves = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSaves = () => saves;
const getServerSaves = () => NONE;
const isSignedIn = (userId: string) => getSession().user?.id === userId;

/** Shows the choice at once and saves it after the ones before it, so they finish in order. */
function choose(userId: string, key: NotificationKey, value: boolean): void {
  const choice: Choice = { value };
  const unsaved = saves.userId === userId ? saves.unsaved : {};
  update({ userId, unsaved: { ...unsaved, [key]: choice }, failed: false });
  queue = queue.then(() => save(userId, key, choice));
}

/** Never rejects, so one failed save doesn't stop the next. */
async function save(userId: string, key: NotificationKey, choice: Choice): Promise<void> {
  let failed = false;
  // Someone else may have signed in while this one waited.
  if (isSignedIn(userId)) {
    try {
      const user = await api('/api/users/me', {
        method: 'PATCH',
        body: { [key]: choice.value },
        schema: userSchema,
        keepalive: true,
      });
      if (isSignedIn(userId)) updateUser(user);
    } catch {
      failed = isSignedIn(userId);
    }
  }
  // Changed again since: the newer choice stays on screen and its own save decides.
  if (saves.userId !== userId || saves.unsaved[key] !== choice) return;
  const unsaved = { ...saves.unsaved };
  delete unsaved[key];
  update({ userId, unsaved, failed: saves.failed || failed });
}

function clearFailure(): void {
  if (saves.failed) update({ ...saves, failed: false });
}

/** The teacher's email choices: what to show, and how to change one. */
export function useNotificationChoices(user: UserDTO) {
  const current = useSyncExternalStore(subscribe, getSaves, getServerSaves);
  const { unsaved, failed } = current.userId === user.id ? current : NONE;

  // A failure that was already shown doesn't come back on the next visit.
  useEffect(() => clearFailure, []);

  return {
    /** The latest choice, or the saved one when nothing is waiting. */
    isOn: (key: NotificationKey) => unsaved[key]?.value ?? user[key],
    choose: (key: NotificationKey, value: boolean) => choose(user.id, key, value),
    failed,
  };
}
