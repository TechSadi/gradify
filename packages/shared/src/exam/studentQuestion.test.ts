import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_RULES, type QuestionDTO } from '../schemas/question';
import { studentQuestionSchema } from '../schemas/student';
import { toStudentQuestion } from './studentQuestion';

const teacherOnly = {
  matchRules: DEFAULT_MATCH_RULES,
  explanation: 'A stack pops what was pushed last.',
  source: 'import' as const,
};
const MCQ: QuestionDTO = {
  ...teacherOnly,
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000b1',
  type: 'mcq',
  stem: 'Which structure is LIFO?',
  points: 2,
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
};
const TRUE_FALSE: QuestionDTO = {
  ...teacherOnly,
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000b2',
  type: 'true_false',
  stem: 'A tree is a graph.',
  points: 1,
  options: [true, false],
  correct: { value: true },
};
const BLANK: QuestionDTO = {
  ...teacherOnly,
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000b3',
  type: 'fill_blank',
  stem: 'Binary search is O(_____).',
  points: 1,
  options: [],
  correct: { accepted: ['log n'] },
};

describe('toStudentQuestion', () => {
  // Answer secrecy (docs/SECURITY.md): a field that appears here reaches every student.
  it('copies only what a student may see', () => {
    expect([MCQ, TRUE_FALSE, BLANK].map((q, index) => toStudentQuestion(q, index + 1))).toEqual([
      {
        id: MCQ.id,
        number: 1,
        type: 'mcq',
        stem: 'Which structure is LIFO?',
        points: 2,
        options: [
          { id: 'o1', text: 'Queue' },
          { id: 'o2', text: 'Stack' },
        ],
      },
      { id: TRUE_FALSE.id, number: 2, type: 'true_false', stem: 'A tree is a graph.', points: 1 },
      {
        id: BLANK.id,
        number: 3,
        type: 'fill_blank',
        stem: 'Binary search is O(_____).',
        points: 1,
      },
    ]);
  });

  it('copies no extra fields of an option', () => {
    const options = [{ id: 'o1', text: 'Stack', isCorrect: true }];
    expect(toStudentQuestion({ ...MCQ, options }, 1).options).toEqual([
      { id: 'o1', text: 'Stack' },
    ]);
  });

  it('fits the strict schema, which refuses the answer', () => {
    const question = toStudentQuestion(MCQ, 1);
    expect(studentQuestionSchema.parse(question)).toEqual(question);
    expect(studentQuestionSchema.safeParse({ ...question, correct: MCQ.correct }).success).toBe(
      false,
    );
  });
});
