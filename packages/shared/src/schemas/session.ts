import { z } from 'zod';
import { JOIN_CODE_LENGTH, MAX_GRACE_SEC } from '../constants';
import type { SessionSettings } from '../types/realtime';
import { deliverySchema, SESSION_MODES, SESSION_STATES, timeLimitSchema } from './exam';

export const CLOSES_BEFORE_OPENS_MESSAGE = 'Choose a closing time after the opening time.';
export const CLOSES_IN_PAST_MESSAGE = 'Choose a closing time that hasn’t passed yet.';

/** What the teacher chooses. The API adds the settings that are always on. */
const sessionChoicesSchema = deliverySchema.omit({ mode: true });

/** What `exam_sessions.settings` holds. */
export const sessionSettingsSchema = z.strictObject({
  ...sessionChoicesSchema.shape,
  // Always on in v1.
  autoSubmitAtZero: z.literal(true),
  oneMinuteSound: z.literal(true),
  showScoreAfterSubmit: z.literal(true),
  graceSec: z.int().min(0).max(MAX_GRACE_SEC),
}) satisfies z.ZodType<SessionSettings>;

const publishFields = {
  /** For this session. The exam keeps its own. */
  timeLimitSec: timeLimitSchema,
  settings: sessionChoicesSchema,
};

export const publishExamSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('live'), ...publishFields }),
  z
    .strictObject({
      mode: z.literal('scheduled'),
      opensAt: z.iso.datetime(),
      closesAt: z.iso.datetime(),
      ...publishFields,
    })
    .refine(({ opensAt, closesAt }) => Date.parse(closesAt) > Date.parse(opensAt), {
      path: ['closesAt'],
      message: CLOSES_BEFORE_OPENS_MESSAGE,
    }),
]);
export type PublishExamInput = z.infer<typeof publishExamSchema>;

/** A session, for the teacher who owns it. Strict, so private columns can't slip in. */
export const sessionSchema = z.strictObject({
  id: z.uuid(),
  examId: z.uuid(),
  versionNo: z.int(),
  mode: z.enum(SESSION_MODES),
  state: z.enum(SESSION_STATES),
  joinCode: z.string().length(JOIN_CODE_LENGTH),
  opensAt: z.iso.datetime().nullable(),
  closesAt: z.iso.datetime().nullable(),
  timeLimitSec: z.int(),
  maxStudents: z.int(),
  settings: sessionSettingsSchema,
  createdAt: z.iso.datetime(),
});
export type SessionDTO = z.infer<typeof sessionSchema>;

export const publishResultSchema = z.strictObject({
  session: sessionSchema,
  joinUrl: z.url(),
  /** The QR code of joinUrl, as an SVG document. */
  qrSvg: z.string(),
});
export type PublishResult = z.infer<typeof publishResultSchema>;
