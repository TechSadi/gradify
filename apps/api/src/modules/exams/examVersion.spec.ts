import { DEFAULT_MATCH_RULES, examSnapshotSchema, type QuestionDTO } from '@gradify/shared';
import { createVersionData } from './examVersion';

const QUESTION: QuestionDTO = {
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000b1',
  type: 'mcq',
  stem: 'Which structure is LIFO?',
  points: 2,
  options: [
    { id: 'o1', text: 'Queue' },
    { id: 'o2', text: 'Stack' },
  ],
  correct: { optionId: 'o2' },
  matchRules: DEFAULT_MATCH_RULES,
  explanation: 'For the teacher.',
  source: 'import',
};
const SECOND: QuestionDTO = {
  ...QUESTION,
  id: '0193b3c4-5d6e-7f80-8a9b-0000000000b2',
  points: 3,
};
const EXAM = {
  title: 'Quiz 3',
  instructions: null,
  timeLimitSec: 900,
  questions: [QUESTION, SECOND],
};

describe('createVersionData', () => {
  it('keeps what grading needs, in order, and the totals', () => {
    const version = createVersionData(EXAM);

    expect(examSnapshotSchema.parse(version.snapshot)).toEqual(version.snapshot);
    const { explanation: _explanation, source: _source, ...published } = QUESTION;
    expect(version.snapshot.questions[0]).toEqual(published);
    expect(version.snapshot.questions.map(({ id }) => id)).toEqual([QUESTION.id, SECOND.id]);
    expect(version).toMatchObject({ totalPoints: 5, questionCount: 2 });
    expect(version.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes the content, not the order of the keys', () => {
    // JSONB stores keys in an order of its own.
    const reordered = {
      questions: [{ ...QUESTION, matchRules: reversed(DEFAULT_MATCH_RULES) }, SECOND],
      timeLimitSec: 900,
      instructions: null,
      title: 'Quiz 3',
    };
    expect(createVersionData(reordered).contentHash).toBe(createVersionData(EXAM).contentHash);
  });

  it('gives other content another hash, the order of questions included', () => {
    const { contentHash } = createVersionData(EXAM);
    expect(createVersionData({ ...EXAM, title: 'Quiz 4' }).contentHash).not.toBe(contentHash);
    expect(createVersionData({ ...EXAM, questions: [SECOND, QUESTION] }).contentHash).not.toBe(
      contentHash,
    );
  });

  it('refuses a question without an answer', () => {
    expect(() =>
      createVersionData({ ...EXAM, questions: [{ ...QUESTION, correct: null }] }),
    ).toThrow();
  });
});

const reversed = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).reverse()) as T;
