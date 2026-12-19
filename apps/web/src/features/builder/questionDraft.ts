import {
  DEFAULT_MATCH_RULES,
  type DraftQuestion,
  MAX_ACCEPTED_ANSWERS,
  MAX_MCQ_OPTIONS,
  MAX_QUESTION_POINTS,
  MIN_QUESTION_POINTS,
  normalize,
  type QuestionDTO,
  type QuestionType,
} from '@gradify/shared';

// Questions while they are edited. `points` is NaN while its field holds no whole number.
export type McqQuestion = Extract<QuestionDTO, { type: 'mcq' }>;
export type TrueFalseQuestion = Extract<QuestionDTO, { type: 'true_false' }>;
export type BlankQuestion = Extract<QuestionDTO, { type: 'fill_blank' }>;

const NEW_OPTION_COUNT = 4;

/** Postgres can't store NUL characters, which text pasted from a PDF may hold. */
export const withoutNul = (text: string) => text.replaceAll('\0', '');

export function newQuestion(type: QuestionType): DraftQuestion {
  const base = {
    stem: '',
    correct: null,
    matchRules: { ...DEFAULT_MATCH_RULES },
    points: 1,
    explanation: null,
  };
  switch (type) {
    case 'mcq': {
      const options = Array.from({ length: NEW_OPTION_COUNT }, (_, index) => ({
        id: `o${index + 1}`,
        text: '',
      }));
      return { ...base, type, options };
    }
    case 'true_false':
      return { ...base, type, options: [true, false] };
    case 'fill_blank':
      return { ...base, type, options: [] };
  }
}

export const hasValidPoints = ({ points }: Pick<DraftQuestion, 'points'>) =>
  Number.isInteger(points) && points >= MIN_QUESTION_POINTS && points <= MAX_QUESTION_POINTS;

/** What the API stores: no id or source, and points that are always valid. */
export function toDraft(question: QuestionDTO, savedPoints: number): DraftQuestion {
  const { id: _id, source: _source, ...draft } = question;
  return { ...draft, points: hasValidPoints(draft) ? draft.points : savedPoints };
}

/** "5" → 5. Anything that is not a whole number → NaN. */
export const parsePoints = (text: string) =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN;

/** A new id, never one that another option has now. */
function nextOptionId({ options }: McqQuestion): string {
  const numbers = options.map(({ id }) => Number(/^o(\d{1,6})$/.exec(id)?.[1] ?? 0));
  return `o${Math.max(0, ...numbers) + 1}`;
}

export const addOption = (question: McqQuestion): McqQuestion =>
  question.options.length >= MAX_MCQ_OPTIONS
    ? question
    : {
        ...question,
        options: [...question.options, { id: nextOptionId(question), text: '' }],
      };

export const setOptionText = (question: McqQuestion, id: string, text: string): McqQuestion => ({
  ...question,
  options: question.options.map((option) => (option.id === id ? { ...option, text } : option)),
});

/** Removing the correct option leaves the question without an answer. */
export const removeOption = (question: McqQuestion, id: string): McqQuestion => ({
  ...question,
  options: question.options.filter((option) => option.id !== id),
  correct: question.correct?.optionId === id ? null : question.correct,
});

/** Null when the answer is already accepted, as grading would compare it. */
export function addAccepted(question: BlankQuestion, text: string): BlankQuestion | null {
  const accepted = question.correct?.accepted ?? [];
  const answer = text.trim();
  if (answer === '' || accepted.length >= MAX_ACCEPTED_ANSWERS) return question;
  const form = normalize(answer, question.matchRules);
  const isKnown = accepted.some(
    (other) => other === answer || (form !== '' && normalize(other, question.matchRules) === form),
  );
  return isKnown ? null : { ...question, correct: { accepted: [...accepted, answer] } };
}

export function removeAccepted(question: BlankQuestion, index: number): BlankQuestion {
  const accepted = (question.correct?.accepted ?? []).filter((_, at) => at !== index);
  return { ...question, correct: accepted.length > 0 ? { accepted } : null };
}

/** The list with the item at `from` moved to `to`. */
export function move<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
