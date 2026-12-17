import type { DraftQuestion, PublishedQuestion } from '../schemas/question';
import type { StudentQuestion } from '../schemas/student';

type StudentFields<Q> = Q extends DraftQuestion | PublishedQuestion
  ? Pick<Q, 'type' | 'stem' | 'points' | 'options'>
  : never;

/**
 * The one place that turns a question into what a student may see, for the exam and for the
 * teacher's preview. It copies an explicit list of fields, so the answer can't slip through.
 */
export function toStudentQuestion(
  question: StudentFields<DraftQuestion | PublishedQuestion> & { id: string },
  number: number,
): StudentQuestion {
  return {
    id: question.id,
    number,
    type: question.type,
    stem: question.stem,
    points: question.points,
    ...(question.type === 'mcq' && {
      options: question.options.map(({ id, text }) => ({ id, text })),
    }),
  };
}
