import { z } from 'zod';
import { QUESTION_TYPES } from './question';

/**
 * A question as a student gets it, in their own order. Strict: no correct answer, match rules,
 * explanation or source may ever be added (docs/SECURITY.md, Answer secrecy).
 */
export const studentQuestionSchema = z.strictObject({
  id: z.uuid(),
  number: z.int(),
  type: z.enum(QUESTION_TYPES),
  stem: z.string(),
  points: z.int(),
  /** Multiple choice only. */
  options: z.array(z.strictObject({ id: z.string(), text: z.string() })).optional(),
});
export type StudentQuestion = z.infer<typeof studentQuestionSchema>;
