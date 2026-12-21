import { z } from 'zod';
import { JOIN_CODE_LENGTH } from '../constants';
import { SESSION_MODES, SESSION_STATES } from './exam';

const time = z.iso.datetime().nullable();
const count = z.int().min(0);

/**
 * One row of GET /api/sessions, for the session's owner. Strict, so private columns can't slip
 * in. `state` is the effective one at `serverNow`; `joinCode` is null once the session ended
 * (the code is released).
 */
export const sessionListItemSchema = z.strictObject({
  id: z.uuid(),
  examId: z.uuid(),
  examTitle: z.string(),
  course: z.string().nullable(),
  mode: z.enum(SESSION_MODES),
  state: z.enum(SESSION_STATES),
  joinCode: z.string().length(JOIN_CODE_LENGTH).nullable(),
  opensAt: time,
  closesAt: time,
  startedAt: time,
  endsAt: time,
  pausedAt: time,
  endedAt: time,
  maxStudents: count,
  joinedCount: count,
  submittedCount: count,
  createdAt: z.iso.datetime(),
});
export type SessionListItem = z.infer<typeof sessionListItemSchema>;

/** Every session not ended, and the latest ended ones (SESSION_LIST_PAST_LIMIT). */
export const sessionListSchema = z.strictObject({
  sessions: z.array(sessionListItemSchema),
  /** Epoch milliseconds, for the client's server clock. */
  serverNow: z.int().nonnegative(),
});
export type SessionListDTO = z.infer<typeof sessionListSchema>;
