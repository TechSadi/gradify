import {
  CLOSES_BEFORE_OPENS_MESSAGE,
  CLOSES_IN_PAST_MESSAGE,
  deliverySchema,
  type ExamDetailDTO,
  type PublishExamInput,
  timeLimitSchema,
} from '@gradify/shared';
import { z } from 'zod';
import { minutesToSeconds } from '@/features/exams/newExamForm';
import { PUBLISH } from './messages';

/** The value of a datetime-local field, in the teacher's time zone, as the API takes it. */
const localDateTime = (missing: string) =>
  z.string().transform((value, ctx) => {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
    ctx.addIssue({ code: 'custom', message: missing });
    return z.NEVER;
  });

const wholeNumberOrNull = (text: string) => {
  if (text === '') return null;
  return /^\d+$/.test(text) ? Number(text) : NaN;
};

// Named as the API names them, so its validation errors land on the fields.
const choices = {
  timeLimitSec: z.string().trim().transform(minutesToSeconds).pipe(timeLimitSchema),
  settings: deliverySchema.omit({ mode: true }).extend({
    strictAutoSubmitAfter: z
      .string()
      .trim()
      .transform(wholeNumberOrNull)
      .pipe(deliverySchema.shape.strictAutoSubmitAfter),
  }),
};

export const publishFormSchema = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('live'), opensAt: z.string(), closesAt: z.string(), ...choices })
    // Dates typed before switching to live stay in the form, but aren't sent.
    .transform(({ opensAt: _opensAt, closesAt: _closesAt, ...live }) => live),
  z
    .object({
      mode: z.literal('scheduled'),
      opensAt: localDateTime(PUBLISH.mode.opensMissing),
      closesAt: localDateTime(PUBLISH.mode.closesMissing),
      ...choices,
    })
    .refine(({ opensAt, closesAt }) => Date.parse(closesAt) > Date.parse(opensAt), {
      path: ['closesAt'],
      message: CLOSES_BEFORE_OPENS_MESSAGE,
      abort: true,
    })
    .refine(({ closesAt }) => Date.parse(closesAt) > Date.now(), {
      path: ['closesAt'],
      message: CLOSES_IN_PAST_MESSAGE,
    }),
]) satisfies z.ZodType<PublishExamInput, unknown>;
export type PublishFormInput = z.input<typeof publishFormSchema>;

/** The fields the API's validation errors can name. */
export const PUBLISH_FIELDS = ['opensAt', 'closesAt', 'timeLimitSec'] as const;

/** Starts from the builder's Delivery card, or from what was chosen at the last publish. */
export function publishFormOf({ delivery, timeLimitSec }: ExamDetailDTO): PublishFormInput {
  const { mode, strictAutoSubmitAfter, ...settings } = delivery;
  return {
    mode,
    opensAt: '',
    closesAt: '',
    timeLimitSec: String(Math.max(1, Math.round(timeLimitSec / 60))),
    settings: { ...settings, strictAutoSubmitAfter: String(strictAutoSubmitAfter ?? '') },
  };
}

/** What is still wrong with the schedule or the time limit, or null. */
export function timingProblem(values: unknown): string | null {
  const fields: readonly PropertyKey[] = PUBLISH_FIELDS;
  const issues = publishFormSchema.safeParse(values).error?.issues ?? [];
  return issues.find(({ path }) => path[0] && fields.includes(path[0]))?.message ?? null;
}
