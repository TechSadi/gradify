import {
  type ExamSnapshot,
  examSnapshotSchema,
  studentAttemptSchema,
  studentSessionInfoSchema,
} from '@gradify/shared';
import { Prisma } from '../../generated/prisma/client';
import {
  type StudentAttemptRow,
  toAttemptResult,
  type StudentSessionRow,
  toStudentAttempt,
  toStudentQuestions,
  toStudentSessionInfo,
} from './student.serializer';

const row = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d',
  joinCode: '482913',
  mode: 'scheduled',
  state: 'scheduled',
  opensAt: new Date('2026-12-01T09:00:00Z'),
  closesAt: new Date('2026-12-01T11:00:00Z'),
  endsAt: null,
  endedAt: null,
  createdAt: new Date('2026-11-30T09:00:00Z'),
  timeLimitSec: 1800,
  maxStudents: 150,
  settings: { allowLateJoin: true, monitoring: 'strict' },
  version: {
    questionCount: 2,
    snapshot: {
      title: 'Data Structures',
      instructions: 'Answer every question. No notes.',
      questions: [{ id: 'q1', correct: { value: true }, matchRules: {}, explanation: 'secret' }],
    },
  },
  owner: { name: 'Dr. Mensah' },
} as unknown as StudentSessionRow;

describe('toStudentSessionInfo', () => {
  it('builds what a student may see, in the state at now', () => {
    const info = toStudentSessionInfo(row, Date.parse('2026-12-01T10:00:00Z'));

    expect(studentSessionInfoSchema.parse(info)).toEqual({
      sessionId: row.id,
      joinCode: '482913',
      mode: 'scheduled',
      state: 'open',
      examTitle: 'Data Structures',
      teacherName: 'Dr. Mensah',
      questionCount: 2,
      timeLimitSec: 1800,
      opensAt: '2026-12-01T09:00:00.000Z',
      closesAt: '2026-12-01T11:00:00.000Z',
      instructions: 'Answer every question. No notes.',
      monitoring: 'strict',
    });
  });

  it('sends the monitoring level, standard when the settings cannot be read', () => {
    expect(toStudentSessionInfo({ ...row, settings: { monitoring: 'off' } }, 0).monitoring).toBe(
      'off',
    );
    expect(toStudentSessionInfo({ ...row, settings: { monitoring: 'x' } }, 0).monitoring).toBe(
      'standard',
    );
    expect(toStudentSessionInfo({ ...row, settings: null }, 0).monitoring).toBe('standard');
  });

  it('sends null instructions when the version has none', () => {
    const version = { ...row.version, snapshot: { title: 'Data Structures', instructions: null } };
    expect(toStudentSessionInfo({ ...row, version }, Date.now()).instructions).toBeNull();
    const old = { ...row.version, snapshot: { title: 'Data Structures' } };
    expect(toStudentSessionInfo({ ...row, version: old }, Date.now()).instructions).toBeNull();
  });

  it('never carries answers, other settings or limits', () => {
    const json = JSON.stringify(toStudentSessionInfo(row, Date.now()));

    for (const secret of [
      'correct',
      'secret',
      'matchRules',
      'allowLateJoin',
      'maxStudents',
      'q1',
    ]) {
      expect(json).not.toContain(secret);
    }
  });
});

// Every field of a question or snapshot that gives the answer away, at any depth.
const ANSWER_KEY_FIELDS = ['correct', 'accepted', 'matchRules', 'explanation', 'source'];

const Q_MCQ = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a51';
const Q_TF = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a52';
const Q_BLANK = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a53';
const RULES = { caseSensitive: false, ignoreAccents: true, ignorePunctuation: true };

/** A frozen version with every kind of answer key, plus fields a draft carries. */
const snapshot: ExamSnapshot = examSnapshotSchema.parse({
  title: 'Data Structures',
  instructions: 'Answer every question. No notes.',
  timeLimitSec: 1800,
  questions: [
    {
      id: Q_MCQ,
      type: 'mcq',
      stem: 'Which structure is last in, first out?',
      points: 2,
      matchRules: RULES,
      options: [
        { id: 'o1', text: 'Queue' },
        { id: 'o2', text: 'Stack' },
        { id: 'o3', text: 'Heap' },
      ],
      correct: { optionId: 'o2' },
    },
    {
      id: Q_TF,
      type: 'true_false',
      stem: 'A tree has no cycles.',
      points: 1,
      matchRules: RULES,
      options: [true, false],
      correct: { value: true },
    },
    {
      id: Q_BLANK,
      type: 'fill_blank',
      stem: 'A FIFO structure is a ___.',
      points: 3,
      matchRules: RULES,
      options: [],
      correct: { accepted: ['queue', 'a queue'] },
    },
  ],
});
// Fields a stored question carries but a frozen one doesn't; they must not leak either.
const withDraftFields = {
  ...snapshot,
  questions: snapshot.questions.map((question) => ({
    ...question,
    explanation: 'Because stacks push and pop at one end.',
    source: 'import',
  })),
} as ExamSnapshot;

const attemptRow = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a50',
  status: 'in_progress',
  startedAt: new Date('2026-12-01T10:00:00Z'),
  deadlineAt: new Date('2026-12-01T10:30:00Z'),
  questionOrder: [Q_BLANK, Q_MCQ, Q_TF],
  optionOrders: { [Q_MCQ]: ['o3', 'o1', 'o2'] },
  version: { snapshot },
  session: {
    settings: { monitoring: 'strict', shuffleOptions: true },
    state: 'running',
    opensAt: null,
    closesAt: null,
    endsAt: new Date('2026-12-01T10:30:00Z'),
    createdAt: new Date('2026-12-01T09:00:00Z'),
    pausedAt: null,
  },
  answers: [
    { questionId: Q_MCQ, response: { optionId: 'o2' }, clientSeq: 4 },
    { questionId: Q_BLANK, response: { text: '' }, clientSeq: 2 },
  ],
} as unknown as StudentAttemptRow;

/** Every key in a JSON value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('toStudentQuestions', () => {
  it('applies the attempt’s question order and option order, then numbers from 1', () => {
    const questions = toStudentQuestions(snapshot, [Q_TF, Q_MCQ, Q_BLANK], {
      [Q_MCQ]: ['o2', 'o3', 'o1'],
    });

    expect(questions.map(({ id, number }) => [id, number])).toEqual([
      [Q_TF, 1],
      [Q_MCQ, 2],
      [Q_BLANK, 3],
    ]);
    expect(questions[1]?.options).toEqual([
      { id: 'o2', text: 'Stack' },
      { id: 'o3', text: 'Heap' },
      { id: 'o1', text: 'Queue' },
    ]);
  });

  it('gives true/false and blank questions no options', () => {
    const questions = toStudentQuestions(snapshot, [Q_TF, Q_BLANK], {});

    for (const question of questions) expect(question).not.toHaveProperty('options');
  });

  it('never copies an explanation or a source, even when a question has them', () => {
    const questions = toStudentQuestions(withDraftFields, [Q_MCQ, Q_TF, Q_BLANK], {});
    const leaked = keysOf(questions).filter((key) => ANSWER_KEY_FIELDS.includes(key));

    expect(leaked).toEqual([]);
    expect(JSON.stringify(questions)).not.toContain('Because stacks');
  });

  it('keeps the version’s option order when the attempt has none for a question', () => {
    const [question] = toStudentQuestions(snapshot, [Q_MCQ], {});

    expect(question?.options?.map(({ id }) => id)).toEqual(['o1', 'o2', 'o3']);
  });
});

describe('toStudentAttempt', () => {
  const NOW = Date.parse('2026-12-01T10:05:00Z');

  it('builds the student payload (pinned: a new field fails this test)', () => {
    const payload = toStudentAttempt(attemptRow, NOW);

    expect(studentAttemptSchema.parse(payload)).toEqual(payload);
    expect(payload).toMatchSnapshot();
  });

  it('never carries a field of the answer key, at any depth', () => {
    const payload = toStudentAttempt(attemptRow, NOW);
    const leaked = keysOf(payload).filter((key) => ANSWER_KEY_FIELDS.includes(key));

    expect(leaked).toEqual([]);
    const json = JSON.stringify(payload);
    for (const secret of ['a queue', 'ignoreAccents', 'shuffleOptions']) {
      expect(json).not.toContain(secret);
    }
  });

  it('refuses a snapshot that is not a frozen version', () => {
    const row = { ...attemptRow, version: { snapshot: withDraftFields } } as StudentAttemptRow;

    expect(() => toStudentAttempt(row, NOW)).toThrow();
  });

  it('uses the attempt’s order and option order', () => {
    const { questions } = toStudentAttempt(attemptRow, NOW);

    expect(questions.map(({ id }) => id)).toEqual([Q_BLANK, Q_MCQ, Q_TF]);
    expect(questions[1]?.options?.map(({ id }) => id)).toEqual(['o3', 'o1', 'o2']);
  });

  it('sends times as epoch milliseconds, monitoring and the instructions', () => {
    const payload = toStudentAttempt(attemptRow, NOW);

    expect(payload.attempt).toEqual({
      id: attemptRow.id,
      status: 'in_progress',
      startedAt: Date.parse('2026-12-01T10:00:00Z'),
      deadlineAt: Date.parse('2026-12-01T10:30:00Z'),
      questionCount: 3,
    });
    expect(payload.serverNow).toBe(NOW);
    expect(payload.monitoring).toBe('strict');
    expect(payload.instructions).toBe('Answer every question. No notes.');
    expect(payload.flags).toEqual([]);
  });

  it("sends the session's state and pause, so a reload knows the exam is paused", () => {
    expect(toStudentAttempt(attemptRow, NOW).session).toEqual({ state: 'running', pausedAt: null });

    const pausedAt = new Date('2026-12-01T10:04:00Z');
    const paused = {
      ...attemptRow,
      session: { ...attemptRow.session, state: 'paused', pausedAt },
    } as StudentAttemptRow;
    expect(toStudentAttempt(paused, NOW).session).toEqual({
      state: 'paused',
      pausedAt: pausedAt.getTime(),
    });
  });

  it('sends the state at now: a live exam past endsAt reads as ended', () => {
    const late = Date.parse('2026-12-01T10:31:00Z');
    expect(toStudentAttempt(attemptRow, late).session.state).toBe('ended');
  });

  it('sends the saved answers by question id with their clientSeq', () => {
    expect(toStudentAttempt(attemptRow, NOW).answers).toEqual({
      [Q_MCQ]: { response: { optionId: 'o2' }, clientSeq: 4 },
      [Q_BLANK]: { response: { text: '' }, clientSeq: 2 },
    });
  });
});

describe('toAttemptResult', () => {
  const submitted = {
    id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a60',
    submitReason: 'time_up' as const,
    score: new Prisma.Decimal('12.00'),
    maxScore: new Prisma.Decimal('15.00'),
  };

  it('builds the score only, as numbers (pinned)', () => {
    expect(toAttemptResult(submitted)).toEqual({
      attemptId: submitted.id,
      reason: 'time_up',
      score: 12,
      maxScore: 15,
      percent: 80,
    });
  });

  it('copies nothing else, even when the row has more', () => {
    const wider = { ...submitted, answers: [{ response: { optionId: 'o2' } }], submitKey: 'k' };

    expect(Object.keys(toAttemptResult(wider)).sort()).toEqual(
      ['attemptId', 'maxScore', 'percent', 'reason', 'score'].sort(),
    );
  });

  it('refuses an attempt that has no result yet', () => {
    expect(() => toAttemptResult({ ...submitted, submitReason: null, score: null })).toThrow();
  });
});
