import { randomUUID } from 'node:crypto';
import {
  type AnswerResponse,
  buildAttemptOrder,
  type ExamSnapshot,
  type SessionSettings,
  type StudentAttempt,
  studentAttemptSchema,
  type StudentQuestion,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExamSession,
  createParticipant,
  DEFAULT_SESSION_SETTINGS,
  examSnapshot,
} from '../support/factories';
import { closeSockets, connectSocket, emitAck, listenTestApp } from '../support/socket';

const RULES = { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false };
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const SHUFFLED = { shuffleQuestions: true, shuffleOptions: true };
const UNSHUFFLED = { shuffleQuestions: false, shuffleOptions: false };

/**
 * Twelve questions: eight multiple choice with six options (2 points each), two true/false (1)
 * and two blanks (3). Long enough that two shuffles are never equal by chance. The correct
 * option sits at a different place in each multiple choice question.
 */
function longSnapshot(): ExamSnapshot {
  const base = () => ({ id: randomUUID(), matchRules: RULES });
  return examSnapshot({
    questions: [
      ...Array.from({ length: 8 }, (_, index) => ({
        ...base(),
        type: 'mcq' as const,
        stem: `Choice ${index}`,
        points: 2,
        options: LETTERS.map((letter, at) => ({ id: `o${at + 1}`, text: `${letter}${index}` })),
        correct: { optionId: `o${(index % LETTERS.length) + 1}` },
      })),
      ...[true, false].map((value) => ({
        ...base(),
        type: 'true_false' as const,
        stem: `Statement ${value}`,
        points: 1,
        options: [true, false] as [true, false],
        correct: { value },
      })),
      ...['queue', 'stack'].map((word) => ({
        ...base(),
        type: 'fill_blank' as const,
        stem: `Blank ${word}`,
        points: 3,
        options: [] as [],
        correct: { accepted: [word] },
      })),
    ],
  });
}

/** What every student answers, by stem; a multiple choice answer is the option's text. */
const ANSWERS: Record<string, string | boolean> = {
  'Choice 0': 'A0',
  'Choice 1': 'F1', // Wrong: B1.
  'Choice 2': 'C2',
  'Choice 3': 'D3',
  'Choice 4': 'A4', // Wrong: E4.
  'Choice 5': 'F5',
  'Choice 6': 'B6', // Wrong: A6.
  'Choice 7': 'B7',
  'Statement true': true,
  'Statement false': true, // Wrong.
  'Blank queue': ' Queue ',
  'Blank stack': 'heap', // Wrong.
};
const WRONG = ['Choice 1', 'Choice 4', 'Choice 6', 'Statement false', 'Blank stack'];
const EXPECTED = { score: 14, maxScore: 24, percent: 58 };

/** Picks the answer from the student's own payload, as a person reading the screen does. */
function respond(question: StudentQuestion): AnswerResponse {
  const answer = ANSWERS[question.stem];
  if (typeof answer === 'boolean') return { value: answer };
  if (answer === undefined) throw new Error(`No answer for ${question.stem}`);
  if (question.type !== 'mcq') return { text: answer };
  const option = question.options?.find(({ text }) => text === answer);
  if (!option) throw new Error(`${question.stem} has no option ${answer}`);
  return { optionId: option.id };
}

const questionOrderOf = ({ questions }: StudentAttempt) => questions.map(({ id }) => id);
/** The option ids of each multiple choice question, by question id. */
const optionOrdersOf = ({ questions }: StudentAttempt) =>
  Object.fromEntries(
    questions
      .filter(({ type }) => type === 'mcq')
      .map(({ id, options }) => [id, (options ?? []).map((option) => option.id)]),
  );

describe('shuffling per student', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
  });
  afterEach(() => closeSockets());
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** A session of the long exam: scheduled and open by default. */
  const examWith = (
    choices: Pick<SessionSettings, 'shuffleQuestions' | 'shuffleOptions'>,
    data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
    snapshot = longSnapshot(),
  ) =>
    createExamSession(
      db.prisma,
      { settings: { ...DEFAULT_SESSION_SETTINGS, ...choices }, ...data },
      snapshot,
    );

  /** The token of a new participant. */
  const join = async (sessionId: string) => {
    const participant = await createParticipant(db.prisma, sessionId);
    return tokens.signStudent({
      participantId: participant.id,
      sessionId,
      tokenHash: participant.tokenHash,
    });
  };
  const start = async (token: string, status = 201) => {
    const res = await t.http().post('/api/student/attempt/start').set(auth(token)).expect(status);
    return studentAttemptSchema.parse(res.body);
  };
  const read = async (token: string) => {
    const res = await t.http().get('/api/student/attempt').set(auth(token)).expect(200);
    return studentAttemptSchema.parse(res.body);
  };

  /** What the student sees is what is stored, and that is the shuffle of their attempt id. */
  const expectSeededOrder = async (
    body: StudentAttempt,
    snapshot: ExamSnapshot,
    choices: Pick<SessionSettings, 'shuffleQuestions' | 'shuffleOptions'>,
  ) => {
    const stored = await db.prisma.attempt.findUniqueOrThrow({
      where: { id: body.attempt.id },
      select: { questionOrder: true, optionOrders: true },
    });
    expect(stored).toEqual(buildAttemptOrder(snapshot, choices, body.attempt.id));
    expect(questionOrderOf(body)).toEqual(stored.questionOrder);
    expect(optionOrdersOf(body)).toEqual(stored.optionOrders);
  };

  /** No two of them see the same questions order or the same option orders. */
  const expectAllDifferent = (attempts: StudentAttempt[]) => {
    const distinct = (values: unknown[]) => new Set(values.map((v) => JSON.stringify(v))).size;
    expect(distinct(attempts.map(questionOrderOf))).toBe(attempts.length);
    // Listed in one fixed question order, so only the options are compared.
    const optionLists = attempts.map((attempt) => Object.entries(optionOrdersOf(attempt)).sort());
    expect(distinct(optionLists)).toBe(attempts.length);
  };

  it('gives two students of a scheduled exam different orders of the same questions', async () => {
    const { session, snapshot } = await examWith(SHUFFLED);

    const first = await start(await join(session.id));
    const second = await start(await join(session.id));

    expectAllDifferent([first, second]);
    for (const body of [first, second]) {
      await expectSeededOrder(body, snapshot, SHUFFLED);
      expect(questionOrderOf(body).sort()).toEqual(snapshot.questions.map(({ id }) => id).sort());
      for (const ids of Object.values(optionOrdersOf(body))) {
        expect(ids.sort()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6']);
      }
      expect(body.questions.map(({ number }) => number)).toEqual(
        snapshot.questions.map((_, index) => index + 1),
      );
    }
  });

  it('gives live students different orders, a late joiner too', async () => {
    const { session, snapshot, teacher } = await examWith(SHUFFLED, {
      mode: 'live',
      state: 'lobby',
      opensAt: null,
      closesAt: null,
    });
    const present = [await join(session.id), await join(session.id)];
    for (const token of present) await connectSocket(url, token);
    const owner = await connectSocket(url, tokens.signAccess(teacher));

    const ack = await emitAck(owner, 'session:start', { sessionId: session.id });
    expect(ack.ok).toBe(true);
    const late = await join(session.id);

    const attempts = [];
    for (const token of [...present, late]) attempts.push(await read(token));
    expectAllDifferent(attempts);
    for (const body of attempts) await expectSeededOrder(body, snapshot, SHUFFLED);
  });

  it('keeps an attempt’s order on every refresh, even if the settings change', async () => {
    const { session } = await examWith(SHUFFLED);
    const token = await join(session.id);
    const first = await start(token);

    expect((await read(token)).questions).toEqual(first.questions);
    expect((await start(token, 200)).questions).toEqual(first.questions);

    // Nothing in the app does this. It shows that the order is read, not worked out again.
    await db.prisma.examSession.update({
      where: { id: session.id },
      data: { settings: { ...DEFAULT_SESSION_SETTINGS, ...UNSHUFFLED } },
    });
    expect((await read(token)).questions).toEqual(first.questions);
    expect((await start(token, 200)).questions).toEqual(first.questions);
  });

  it('shuffles only the questions when only that is on', async () => {
    const choices = { shuffleQuestions: true, shuffleOptions: false };
    const { session, snapshot } = await examWith(choices);

    const body = await start(await join(session.id));

    await expectSeededOrder(body, snapshot, choices);
    expect(questionOrderOf(body)).not.toEqual(snapshot.questions.map(({ id }) => id));
    for (const ids of Object.values(optionOrdersOf(body))) {
      expect(ids).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6']);
    }
  });

  it('shuffles only multiple choice options when only that is on', async () => {
    const choices = { shuffleQuestions: false, shuffleOptions: true };
    const { session, snapshot } = await examWith(choices);

    const body = await start(await join(session.id));

    await expectSeededOrder(body, snapshot, choices);
    expect(questionOrderOf(body)).toEqual(snapshot.questions.map(({ id }) => id));
    const orders = Object.values(optionOrdersOf(body));
    expect(orders).toHaveLength(8);
    expect(orders.some((ids) => ids.join() !== 'o1,o2,o3,o4,o5,o6')).toBe(true);
    // True/false is never in the stored orders: the screen always shows True, then False.
    const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: body.attempt.id } });
    const mcqIds = snapshot.questions.filter(({ type }) => type === 'mcq').map(({ id }) => id);
    expect(Object.keys(stored.optionOrders as object).sort()).toEqual(mcqIds.sort());
  });

  it('scores the same answers the same with and without shuffling', async () => {
    const snapshot = longSnapshot();
    const shuffled = await examWith(SHUFFLED, {}, snapshot);
    const plain = await examWith(UNSHUFFLED, {}, snapshot);

    /** Takes the exam from top to bottom in the student's own order. */
    const take = async (sessionId: string) => {
      const token = await join(sessionId);
      const body = await start(token);
      const socket = await connectSocket(url, token);
      for (const question of body.questions) {
        const saved = await emitAck(socket, 'answer:save', {
          attemptId: body.attempt.id,
          questionId: question.id,
          response: respond(question),
          clientSeq: 1,
          timeSpentMs: 0,
        });
        expect(saved).toMatchObject({ ok: true, data: { stale: false } });
      }
      const res = await t
        .http()
        .post('/api/student/attempt/submit')
        .set(auth(token))
        .send({ submitKey: randomUUID() })
        .expect(200);
      const answers = await db.prisma.answer.findMany({ where: { attemptId: body.attempt.id } });
      const marks = Object.fromEntries(
        answers.map((a) => [a.questionId, [a.isCorrect, Number(a.pointsAwarded)]]),
      );
      return { body, result: res.body as unknown, marks };
    };

    const runs = [
      await take(shuffled.session.id),
      await take(shuffled.session.id),
      await take(plain.session.id),
    ];

    expectAllDifferent(runs.map(({ body }) => body));
    const expectedMarks = Object.fromEntries(
      snapshot.questions.map(({ id, stem, points }) => {
        const right = !WRONG.includes(stem);
        return [id, [right, right ? points : 0]];
      }),
    );
    for (const { result, marks } of runs) {
      expect(result).toMatchObject(EXPECTED);
      expect(marks).toEqual(expectedMarks);
    }
  });
});
