import {
  copyTitle,
  createExamSchema,
  type DuplicateExamInput,
  type ExamDetailDTO,
} from '@gradify/shared';
import { z } from 'zod';

/** The time limit is typed in whole minutes. Anything else fails the shared rule's message. */
export const minutesToSeconds = (text: string) => (/^\d+$/.test(text) ? Number(text) * 60 : NaN);

export const newExamFormSchema = z.object({
  title: createExamSchema.shape.title,
  course: createExamSchema.shape.course.unwrap().unwrap(),
  // Named as the API names it, so its validation errors land on the field.
  timeLimitSec: z
    .string()
    .trim()
    .transform(minutesToSeconds)
    .pipe(createExamSchema.shape.timeLimitSec),
  instructions: createExamSchema.shape.instructions.unwrap().unwrap(),
});
export type NewExamInput = z.input<typeof newExamFormSchema>;
export type NewExamValues = z.output<typeof newExamFormSchema>;

export const FIELDS = ['title', 'course', 'timeLimitSec', 'instructions'] as const;

export const EMPTY_FORM: NewExamInput = {
  title: '',
  course: '',
  timeLimitSec: '',
  instructions: '',
};

type ExamDetails = Pick<ExamDetailDTO, 'title' | 'course' | 'timeLimitSec' | 'instructions'>;

/** The form filled with an exam's details. */
export const formOf = (exam: ExamDetails): NewExamInput => ({
  title: exam.title,
  course: exam.course ?? '',
  timeLimitSec: String(Math.max(1, Math.round(exam.timeLimitSec / 60))),
  instructions: exam.instructions ?? '',
});

/** What the copy of an exam starts with, as the API would name it. */
export const formOfCopy = (exam: ExamDetails): NewExamInput => ({
  ...formOf(exam),
  title: copyTitle(exam.title),
});

/** Only the fields the teacher changed: the API keeps the rest exactly as it is. */
export function changesOf(
  values: NewExamValues,
  dirty: Partial<Record<(typeof FIELDS)[number], boolean>>,
): NonNullable<DuplicateExamInput> {
  return Object.fromEntries(
    FIELDS.filter((field) => dirty[field]).map((field) => [field, values[field]]),
  );
}
