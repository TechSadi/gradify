import { randomUUID } from 'node:crypto';
import { type ClientEventName, DEFAULT_DELIVERY, type ErrorCode } from '@gradify/shared';
import ExcelJS from 'exceljs';
import { TokensService } from '../../src/modules/auth/tokens';
import { RealtimeGateway } from '../../src/realtime/gateway';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExam,
  createExamSession,
  createParticipant,
  createQuestion,
  createSession,
  createTeacher,
  createVersion,
} from '../support/factories';
import { pdfText } from '../support/pdfText';
import {
  closeSockets,
  connectSocket,
  emitAck,
  handshakeError,
  listenTestApp,
} from '../support/socket';

/**
 * The authorization matrix (docs/SECURITY.md, Authorization): every route as each identity.
 * Widen COVERED as other teacher routes are built.
 */
const COVERED = ['/api/exams', '/api/dashboard', '/api/sessions'];

interface Route {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string;
  body?: (questionId: string) => object;
}

const DELIVERY = { ...DEFAULT_DELIVERY, mode: 'scheduled' };
const { mode: _mode, ...settings } = DEFAULT_DELIVERY;
const PUBLISH = { mode: 'live', timeLimitSec: 900, settings };
const QUESTION = { type: 'true_false', stem: 'Changed', correct: null, points: 1 };

const ROUTES: Route[] = [
  { method: 'get', path: '/api/dashboard/stats' },
  { method: 'get', path: '/api/sessions' },
  { method: 'post', path: '/api/sessions/:id/duplicate' },
  { method: 'get', path: '/api/sessions/:id/results' },
  { method: 'get', path: '/api/sessions/:id/students' },
  { method: 'get', path: '/api/sessions/:id/trends' },
  { method: 'get', path: '/api/sessions/:id/participants/:pid' },
  { method: 'get', path: '/api/sessions/:id/export.xlsx' },
  { method: 'get', path: '/api/sessions/:id/export.pdf' },
  { method: 'get', path: '/api/exams' },
  { method: 'post', path: '/api/exams', body: () => ({ title: 'Mine', timeLimitSec: 900 }) },
  { method: 'get', path: '/api/exams/:id' },
  { method: 'patch', path: '/api/exams/:id', body: () => ({ title: 'Changed' }) },
  { method: 'patch', path: '/api/exams/:id/delivery', body: () => DELIVERY },
  { method: 'delete', path: '/api/exams/:id' },
  { method: 'post', path: '/api/exams/:id/duplicate' },
  { method: 'post', path: '/api/exams/:id/publish', body: () => PUBLISH },
  { method: 'post', path: '/api/exams/:id/questions', body: () => QUESTION },
  {
    method: 'patch',
    path: '/api/exams/:id/questions/order',
    body: (questionId) => ({ questionIds: [questionId] }),
  },
  { method: 'patch', path: '/api/exams/:id/questions/:questionId', body: () => QUESTION },
  { method: 'delete', path: '/api/exams/:id/questions/:questionId' },
  { method: 'post', path: '/api/exams/:id/questions/:questionId/duplicate' },
];

/**
 * Student routes need no teacher (students have no accounts). Lookup and join are open to
 * anyone with a code; the token route needs the session's participant cookie; the attempt
 * routes need a student access token and only ever touch that participant's attempt.
 */
const STUDENT_ROUTES: Route[] = [
  { method: 'post', path: '/api/student/lookup' },
  { method: 'post', path: '/api/student/join' },
  { method: 'post', path: '/api/student/sessions/:id/token' },
  { method: 'post', path: '/api/student/attempt/start' },
  { method: 'get', path: '/api/student/attempt' },
  // Needs a valid body, or validation would answer before the participant is known.
  {
    method: 'post',
    path: '/api/student/attempt/submit',
    body: () => ({ submitKey: randomUUID() }),
  },
  { method: 'get', path: '/api/student/attempt/result' },
];

const SUBMIT_ROUTE = STUDENT_ROUTES.find(({ path }) => path === '/api/student/attempt/submit');

/** Student routes behind a student access token. */
const STUDENT_TOKEN_ROUTES = named(
  STUDENT_ROUTES.filter(({ path }) => path.startsWith('/api/student/attempt')),
);

type Identity = 'studentX' | 'studentY' | 'owner' | 'otherTeacher';

/**
 * Every socket event with a handler, as each identity. Student X owns the attempt; student Y
 * is in the same session; the owner is the teacher of that session. `ok` or the error code.
 */
const SOCKET_EVENTS: Record<string, Record<Identity, 'ok' | ErrorCode>> = {
  'attempt:watch': {
    studentX: 'ok',
    studentY: 'NOT_FOUND',
    owner: 'FORBIDDEN',
    otherTeacher: 'FORBIDDEN',
  },
  'answer:save': {
    studentX: 'ok',
    studentY: 'NOT_FOUND',
    owner: 'FORBIDDEN',
    otherTeacher: 'FORBIDDEN',
  },
  'integrity:event': {
    studentX: 'ok',
    studentY: 'NOT_FOUND',
    owner: 'FORBIDDEN',
    otherTeacher: 'FORBIDDEN',
  },
  'clock:ping': { studentX: 'ok', studentY: 'ok', owner: 'ok', otherTeacher: 'ok' },
  'live:watch': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'ok',
    otherTeacher: 'NOT_FOUND',
  },
  'live:unwatch': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'ok',
    otherTeacher: 'NOT_FOUND',
  },
  // The fixture is a scheduled, open session: the owner gets past ownership to the state check,
  // which only session:end (any mode) passes. It ends the session, after which only the other
  // teacher asks, and ownership comes first.
  'session:start': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'INVALID_TRANSITION',
    otherTeacher: 'NOT_FOUND',
  },
  'session:pause': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'INVALID_TRANSITION',
    otherTeacher: 'NOT_FOUND',
  },
  'session:resume': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'INVALID_TRANSITION',
    otherTeacher: 'NOT_FOUND',
  },
  'session:end': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'ok',
    otherTeacher: 'NOT_FOUND',
  },
  // For student X's participant: the owner of an open session may, no one else.
  'participant:allow-rejoin': {
    studentX: 'FORBIDDEN',
    studentY: 'FORBIDDEN',
    owner: 'ok',
    otherTeacher: 'NOT_FOUND',
  },
};

function nameOf({ method, path }: Route): string {
  return `${method.toUpperCase()} ${path}`;
}
function named(routes: Route[]) {
  return routes.map((route) => [nameOf(route), route] as const);
}
const having = (param: string) => named(ROUTES.filter(({ path }) => path.includes(param)));

describe('authorization matrix', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  /**
   * A teacher with one exam of one question, ready to publish, and an ended live session of it
   * (the id that session routes use) with one participant (the id of `:pid`).
   */
  const createOwner = async (emailVerifiedAt: Date | null = new Date()) => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt });
    const exam = await createExam(db.prisma, teacher.id);
    const question = await createQuestion(db.prisma, exam.id, { correct: { value: true } });
    const version = await createVersion(db.prisma, exam);
    await db.prisma.exam.update({ where: { id: exam.id }, data: { currentVersionId: version.id } });
    const session = await createSession(db.prisma, version, {
      state: 'ended',
      endedAt: new Date(),
    });
    const participant = await createParticipant(db.prisma, session.id);
    return {
      teacherId: teacher.id,
      examId: exam.id,
      questionId: question.id,
      sessionId: session.id,
      participantId: participant.id,
      token: tokens.signAccess(teacher),
    };
  };

  const call = (
    route: Route,
    ids: { examId: string; questionId: string; sessionId: string; participantId?: string },
    token?: string,
  ) => {
    const id = route.path.startsWith('/api/sessions/') ? ids.sessionId : ids.examId;
    const path = route.path
      .replace(':pid', ids.participantId ?? randomUUID())
      .replace(':questionId', ids.questionId)
      .replace(':id', id);
    const req = t.http()[route.method](path);
    if (token !== undefined) void req.set('Authorization', `Bearer ${token}`);
    return route.body ? req.send(route.body(ids.questionId)) : req;
  };
  const examsOf = ({ teacherId }: { teacherId: string }) =>
    db.prisma.exam.findMany({
      where: { ownerId: teacherId },
      include: { questions: true, versions: true, sessions: true },
    });

  it('has an entry for every route', () => {
    const registered = registeredRoutes(t).filter((route) =>
      COVERED.some((prefix) => route.includes(` ${prefix}`)),
    );

    expect(registered.sort()).toEqual(ROUTES.map(nameOf).sort());
  });

  it('has an entry for every student route', () => {
    const registered = registeredRoutes(t).filter((route) => route.includes(' /api/student'));

    expect(registered.sort()).toEqual(STUDENT_ROUTES.map(nameOf).sort());
  });

  it('answers student lookups and joins without a teacher', async () => {
    const owner = await createOwner();
    await call(
      { method: 'post', path: '/api/exams/:id/publish', body: () => PUBLISH },
      owner,
      owner.token,
    ).expect(201);
    // Not the fixture's ended session: the one just published.
    const [session] = await db.prisma.examSession.findMany({
      where: { examId: owner.examId, state: { not: 'ended' } },
    });
    const code = session?.joinCode ?? '';

    await t.http().post('/api/student/lookup').send({ code }).expect(200);
    await t.http().post('/api/student/join').send({ code, name: 'Ama Owusu' }).expect(201);
  });

  it('gives a student token only for the cookie of that session', async () => {
    const owner = await createOwner();
    const publish = {
      method: 'post',
      path: '/api/exams/:id/publish',
      body: () => PUBLISH,
    } as const;
    await call(publish, owner, owner.token).expect(201);
    await call(publish, owner, owner.token).expect(201);
    const [a, b] = await db.prisma.examSession.findMany({
      where: { examId: owner.examId, state: { not: 'ended' } },
      orderBy: { createdAt: 'asc' },
    });
    const student = t.http();
    await student
      .post('/api/student/join')
      .send({ code: a?.joinCode, name: 'Ama Owusu' })
      .expect(201);

    await student.post(`/api/student/sessions/${a?.id}/token`).expect(200);
    const res = await student.post(`/api/student/sessions/${b?.id}/token`).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    // A teacher token is not a participant cookie, even the owner's.
    await t
      .http()
      .post(`/api/student/sessions/${a?.id}/token`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(401);
  });

  it.each(named(ROUTES))('%s lets the owner in', async (_name, route) => {
    const owner = await createOwner();

    const res = await call(route, owner, owner.token);

    expect([200, 201, 204]).toContain(res.status);
  });

  it.each(named(ROUTES))('%s needs a signed-in teacher', async (_name, route) => {
    const owner = await createOwner();
    const before = await examsOf(owner);

    const res = await call(route, owner).expect(401);

    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(await examsOf(owner)).toEqual(before);
  });

  it.each(named(ROUTES))('%s needs a verified email', async (_name, route) => {
    const owner = await createOwner(null);
    const before = await examsOf(owner);

    const res = await call(route, owner, owner.token).expect(403);

    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(await examsOf(owner)).toEqual(before);
  });

  it.each(having(':id'))('%s hides another teacher’s exam or session', async (_name, route) => {
    const a = await createOwner();
    const b = await createOwner();
    const before = await examsOf(b);

    const res = await call(route, b, a.token).expect(404);

    expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'We couldn’t find that.' });
    expect(await examsOf(b)).toEqual(before);
  });

  it.each(having(':questionId'))(
    '%s hides another teacher’s question inside my exam',
    async (_name, route) => {
      const a = await createOwner();
      const b = await createOwner();
      const before = [await examsOf(a), await examsOf(b)];

      const res = await call(route, { ...a, questionId: b.questionId }, a.token).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      expect([await examsOf(a), await examsOf(b)]).toEqual(before);
    },
  );

  it.each(having(':pid'))(
    '%s hides another teacher’s participant inside my session',
    async (_name, route) => {
      const a = await createOwner();
      const b = await createOwner();

      const res = await call(route, { ...a, participantId: b.participantId }, a.token).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
    },
  );

  describe('student attempt routes', () => {
    /** Student X started; student Y joined the same session and hasn't. */
    const setupStudents = async () => {
      const exam = await createExamSession(db.prisma);
      const participantIds: string[] = [];
      const sign = async () => {
        const participant = await createParticipant(db.prisma, exam.session.id);
        participantIds.push(participant.id);
        return tokens.signStudent({
          participantId: participant.id,
          sessionId: exam.session.id,
          tokenHash: participant.tokenHash,
        });
      };
      return { ...exam, x: await sign(), y: await sign() };
    };
    const callStudent = (route: Route, token?: string) => {
      const req = t.http()[route.method](route.path);
      if (token !== undefined) void req.set('Authorization', `Bearer ${token}`);
      return route.body ? req.send(route.body('')) : req;
    };

    it.each(STUDENT_TOKEN_ROUTES)('%s lets the participant in', async (_name, route) => {
      const { x } = await setupStudents();
      await callStudent({ method: 'post', path: '/api/student/attempt/start' }, x);
      // The result exists only once the attempt is submitted.
      if (route.path === '/api/student/attempt/result' && SUBMIT_ROUTE) {
        await callStudent(SUBMIT_ROUTE, x).expect(200);
      }

      const res = await callStudent(route, x);

      expect([200, 201]).toContain(res.status);
    });

    it.each(STUDENT_TOKEN_ROUTES)('%s needs a student token', async (_name, route) => {
      const { teacher } = await setupStudents();

      await callStudent(route).expect(401);
      const res = await callStudent(route, tokens.signAccess(teacher)).expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('never shows student Y the attempt of student X', async () => {
      const { x, y } = await setupStudents();
      await callStudent({ method: 'post', path: '/api/student/attempt/start' }, x).expect(201);

      await callStudent({ method: 'get', path: '/api/student/attempt' }, y).expect(404);
    });

    it('never lets student Y submit or read the result of student X', async () => {
      const { x, y } = await setupStudents();
      await callStudent({ method: 'post', path: '/api/student/attempt/start' }, x).expect(201);

      if (SUBMIT_ROUTE) await callStudent(SUBMIT_ROUTE, y).expect(404);
      await callStudent({ method: 'get', path: '/api/student/attempt/result' }, y).expect(404);
      const res = await callStudent({ method: 'get', path: '/api/student/attempt' }, x).expect(200);
      expect((res.body as { attempt: { status: string } }).attempt.status).toBe('in_progress');
    });
  });

  describe('socket events', () => {
    let url: string;

    beforeAll(async () => {
      url = await listenTestApp(t);
    });
    afterEach(() => closeSockets());
    afterAll(() => closeSockets());

    it('has an entry for every socket event with a handler', () => {
      const events = t.app.get(RealtimeGateway).events;

      expect([...events].sort()).toEqual(Object.keys(SOCKET_EVENTS).sort());
    });

    it('refuses a socket without a token, or with a refresh-less garbage token', async () => {
      expect((await handshakeError(url)).code).toBe('UNAUTHENTICATED');
      expect((await handshakeError(url, 'a.b.c')).code).toBe('UNAUTHENTICATED');
    });

    it.each(Object.entries(SOCKET_EVENTS))('%s as each identity', async (event, expected) => {
      const exam = await createExamSession(db.prisma);
      const participantIds: string[] = [];
      const sign = async () => {
        const participant = await createParticipant(db.prisma, exam.session.id);
        participantIds.push(participant.id);
        return tokens.signStudent({
          participantId: participant.id,
          sessionId: exam.session.id,
          tokenHash: participant.tokenHash,
        });
      };
      const x = await sign();
      const started = await t
        .http()
        .post('/api/student/attempt/start')
        .set('Authorization', `Bearer ${x}`)
        .expect(201);
      const attemptId = (started.body as { attempt: { id: string } }).attempt.id;
      const [question] = exam.snapshot.questions;
      const other = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const identities: Record<Identity, string> = {
        studentX: x,
        studentY: await sign(),
        owner: tokens.signAccess(exam.teacher),
        otherTeacher: tokens.signAccess(other),
      };
      const payloads: Record<string, unknown> = {
        'attempt:watch': { attemptId },
        'answer:save': {
          attemptId,
          questionId: question?.id,
          response: { optionId: 'o2' },
          timeSpentMs: 0,
        },
        'integrity:event': { attemptId, type: 'tab_hidden', at: Date.now() },
        'clock:ping': { clientSentAt: Date.now() },
        'live:watch': { sessionId: exam.session.id },
        'live:unwatch': { sessionId: exam.session.id },
        'session:start': { sessionId: exam.session.id },
        'session:pause': { sessionId: exam.session.id },
        'session:resume': { sessionId: exam.session.id },
        'session:end': { sessionId: exam.session.id },
        'participant:allow-rejoin': {
          sessionId: exam.session.id,
          participantId: participantIds[0],
        },
      };

      let seq = 0;
      for (const [identity, outcome] of Object.entries(expected) as [Identity, string][]) {
        const socket = await connectSocket(url, identities[identity]);
        const base = payloads[event] as Record<string, unknown>;
        const payload = event === 'answer:save' ? { ...base, clientSeq: ++seq } : base;

        const ack = await emitAck(socket, event as ClientEventName, payload);

        if (outcome === 'ok') expect({ identity, ok: ack.ok }).toEqual({ identity, ok: true });
        else
          expect({ identity, code: !ack.ok && ack.error.code }).toEqual({
            identity,
            code: outcome,
          });
      }
      // Only student X's save reached the database.
      expect(
        await db.prisma.answer.findMany({ where: { attemptId }, select: { clientSeq: true } }),
      ).toEqual(event === 'answer:save' ? [{ clientSeq: 1 }] : []);
      // And only their monitoring event.
      expect(await db.prisma.integrityEvent.count({ where: { attemptId } })).toBe(
        event === 'integrity:event' ? 1 : 0,
      );
    });
  });

  describe('per-student per-question answers', () => {
    let url: string;

    beforeAll(async () => {
      // The socket-events block may already have started the server: reuse it.
      const server = t.app.getHttpServer() as import('node:http').Server;
      if (server.listening) {
        const { port } = server.address() as import('node:net').AddressInfo;
        url = `http://127.0.0.1:${port}`;
      } else {
        url = await listenTestApp(t);
      }
    });
    afterAll(() => closeSockets());

    /** Typed by one student only: no teacher response may ever contain it. */
    const SENTINEL = 'zebra-sentinel-only-one-student-typed-this';
    /** Keys that name a student. */
    const IDENTITY_KEYS = new Set(['participantId', 'name']);
    /** Keys that hold one question's answer. */
    const PER_QUESTION_KEYS = new Set([
      'questionId',
      'response',
      'responses',
      'isCorrect',
      'pointsAwarded',
      'timeSpentMs',
      'answer',
      'answers',
    ]);

    function objectsIn(value: unknown, found: Record<string, unknown>[] = []) {
      if (Array.isArray(value)) {
        for (const item of value) objectsIn(item, found);
      } else if (value !== null && typeof value === 'object') {
        found.push(value as Record<string, unknown>);
        for (const item of Object.values(value)) objectsIn(item, found);
      }
      return found;
    }

    /** Objects that pair a student with a question's answer, anywhere in a body. */
    const pairings = (body: unknown) =>
      objectsIn(body).filter((object) => {
        const keys = Object.keys(object);
        return (
          keys.some((key) => IDENTITY_KEYS.has(key)) &&
          keys.some((key) => PER_QUESTION_KEYS.has(key))
        );
      });

    /**
     * Every body as JSON (when it is) and as text. A spreadsheet is a zip, so its text is the
     * value of every cell, read back with ExcelJS; a PDF's text is read back with pdf.js. The
     * check looks inside the file.
     */
    function bodyOf(
      res: unknown,
      done: (error: Error | null, body: { body: unknown; text: string }) => void,
    ) {
      const stream = res as NodeJS.ReadableStream & {
        headers: Record<string, string | undefined>;
      };
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const type = stream.headers['content-type'] ?? '';
        if (type.startsWith('application/vnd.openxmlformats-officedocument.spreadsheetml')) {
          const workbook = new ExcelJS.Workbook();
          workbook.xlsx.load(buffer as unknown as ArrayBuffer).then(
            () => {
              const cells: string[] = [];
              workbook.eachSheet((sheet) =>
                sheet.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value)))),
              );
              done(null, { body: null, text: cells.join('\n') });
            },
            (error: Error) => done(error, { body: null, text: '' }),
          );
          return;
        }
        if (type.startsWith('application/pdf')) {
          pdfText(buffer).then(
            ({ text }) => done(null, { body: null, text }),
            (error: Error) => done(error, { body: null, text: '' }),
          );
          return;
        }
        const text = buffer.toString('utf8');
        let body: unknown = null;
        if (type.startsWith('application/json')) body = JSON.parse(text) as unknown;
        done(null, { body, text });
      });
    }

    it('no teacher route or socket snapshot exposes them', async () => {
      const exam = await createExamSession(db.prisma);
      const [mcq, tf, blank] = exam.snapshot.questions;
      const students = [
        { text: SENTINEL, optionId: 'o1', value: false, score: 0 },
        { text: 'shared wrong', optionId: 'o2', value: true, score: 3 },
        { text: 'shared wrong', optionId: 'o3', value: true, score: 1 },
      ];
      const participantIds: string[] = [];
      for (const student of students) {
        const attempt = await createAttempt(db.prisma, exam.session, {
          status: 'submitted',
          startedAt: new Date(Date.now() - 600_000),
          submittedAt: new Date(),
          score: student.score,
          maxScore: 5,
          durationSec: 600,
          submitReason: 'student',
        });
        participantIds.push(attempt.participantId);
        const answers = [
          {
            questionId: mcq!.id,
            response: { optionId: student.optionId },
            isCorrect: student.optionId === 'o2',
          },
          { questionId: tf!.id, response: { value: student.value }, isCorrect: student.value },
          { questionId: blank!.id, response: { text: student.text }, isCorrect: false },
        ];
        for (const [index, answer] of answers.entries()) {
          await db.prisma.answer.create({
            data: { attemptId: attempt.id, ...answer, clientSeq: index + 1, timeSpentMs: 10_000 },
          });
        }
      }
      const token = tokens.signAccess(exam.teacher);
      const ids: Record<string, string> = {
        '/api/sessions/': exam.session.id,
        '/api/exams/': exam.exam.id,
      };

      // Every GET route the app registers, as the owner of the session. Student routes are left
      // out: they give a student only their own attempt.
      const routes = registeredRoutes(t).filter(
        (route) => route.startsWith('GET ') && !route.includes(' /api/student'),
      );
      const statuses: Record<string, number> = {};
      for (const route of routes) {
        const template = route.slice('GET '.length);
        const prefix = Object.keys(ids).find((start) => template.startsWith(start));
        const path = template
          .replace(':id', prefix ? ids[prefix]! : randomUUID())
          // The student who typed the sentinel.
          .replace(':pid', participantIds[0]!)
          .replace(/:[a-zA-Z]+/g, '1');
        const res = await t
          .http()
          .get(path)
          .set('Authorization', `Bearer ${token}`)
          .buffer(true)
          .parse(bodyOf);
        statuses[template] = res.status;
        const { body, text } = res.body as { body: unknown; text: string };
        const raw = `${JSON.stringify(body ?? null)}${text}`;

        expect({ route, leaks: raw.includes(SENTINEL) }).toEqual({ route, leaks: false });
        expect({ route, pairings: pairings(body) }).toEqual({ route, pairings: [] });
      }
      // The routes that read answers were really reached.
      expect(statuses).toMatchObject({
        '/api/sessions/:id/results': 200,
        '/api/sessions/:id/students': 200,
        '/api/sessions/:id/trends': 200,
        '/api/sessions/:id/participants/:pid': 200,
        '/api/sessions/:id/export.xlsx': 200,
        '/api/sessions/:id/export.pdf': 200,
      });

      // The live monitor's snapshot: roster counts only.
      const socket = await connectSocket(url, token);
      const ack = await emitAck(socket, 'live:watch', { sessionId: exam.session.id });
      expect(ack.ok).toBe(true);
      expect(JSON.stringify(ack)).not.toContain(SENTINEL);
      expect(pairings(ack)).toEqual([]);
    });
  });

  it('does not let another teacher’s question into my order', async () => {
    const a = await createOwner();
    const b = await createOwner();
    const before = await examsOf(b);

    await t
      .http()
      .patch(`/api/exams/${a.examId}/questions/order`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ questionIds: [b.questionId] })
      .expect(400);

    expect(await examsOf(b)).toEqual(before);
  });
});

interface RouterLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/** What Nest registered in Express, such as "GET /api/exams/:id". */
function registeredRoutes({ app }: TestApp): string[] {
  const stack = app.getHttpAdapter().getInstance().router.stack as unknown as RouterLayer[];
  return stack.flatMap(({ route }) =>
    route
      ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path}`)
      : [],
  );
}
