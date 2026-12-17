import { DEFAULT_DELIVERY } from '@gradify/shared';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createQuestion, createTeacher } from '../support/factories';

/**
 * The authorization matrix (docs/SECURITY.md, Authorization): every route as each identity.
 * Widen COVERED as other teacher routes are built.
 */
const COVERED = ['/api/exams', '/api/dashboard'];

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

const nameOf = ({ method, path }: Route) => `${method.toUpperCase()} ${path}`;
const named = (routes: Route[]) => routes.map((route) => [nameOf(route), route] as const);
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

  /** A teacher with one exam of one question, ready to publish. */
  const createOwner = async (emailVerifiedAt: Date | null = new Date()) => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt });
    const exam = await createExam(db.prisma, teacher.id);
    const question = await createQuestion(db.prisma, exam.id, { correct: { value: true } });
    return {
      teacherId: teacher.id,
      examId: exam.id,
      questionId: question.id,
      token: tokens.signAccess(teacher),
    };
  };

  const call = (route: Route, ids: { examId: string; questionId: string }, token?: string) => {
    const path = route.path.replace(':questionId', ids.questionId).replace(':id', ids.examId);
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

  it.each(having(':id'))('%s hides another teacher’s exam', async (_name, route) => {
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

      const res = await call(route, { examId: a.examId, questionId: b.questionId }, a.token).expect(
        404,
      );

      expect(res.body.error.code).toBe('NOT_FOUND');
      expect([await examsOf(a), await examsOf(b)]).toEqual(before);
    },
  );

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
