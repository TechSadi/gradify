import { setTimeout as sleep } from 'node:timers/promises';
import { ERROR_MESSAGES, GRACE_SEC, studentAttemptSchema } from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens';
import { SessionCommandsService } from '../../src/modules/live/sessionCommands.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DeadlineScheduler, SCHEDULER_OPTIONS } from '../../src/realtime/deadlineScheduler';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createExamSession,
  createParticipant,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';
import {
  closeSockets,
  connectSocket,
  emitAck,
  listenTestApp,
  record,
  waitFor,
} from '../support/socket';

const HOUR_MS = 3_600_000;
const NO_GRACE = { ...DEFAULT_SESSION_SETTINGS, graceSec: 0 };

/** Waits until `check` returns something truthy, or fails after `timeoutMs`. */
async function eventually<T>(check: () => Promise<T>, timeoutMs = 5_000): Promise<NonNullable<T>> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > until) throw new Error('Timed out waiting');
    await sleep(50);
  }
}

const submittedAttempt = (db: TestDatabase, id: string) => () =>
  db.prisma.attempt.findFirst({ where: { id, status: 'submitted' } });

/** A student who joined a scheduled, open session, and their token. */
async function joined(
  t: TestApp,
  db: TestDatabase,
  data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
) {
  const exam = await createExamSession(db.prisma, data);
  const participant = await createParticipant(db.prisma, exam.session.id);
  const token = t.app.get(TokensService).signStudent({
    participantId: participant.id,
    sessionId: exam.session.id,
    tokenHash: participant.tokenHash,
  });
  return { ...exam, participant, token };
}

async function startAttempt(t: TestApp, token: string): Promise<string> {
  const res = await t
    .http()
    .post('/api/student/attempt/start')
    .set('Authorization', `Bearer ${token}`)
    .expect(201);
  return studentAttemptSchema.parse(res.body).attempt.id;
}

/** An attempt that started 30 min ago and whose deadline passed `agoMs` ago, written directly. */
async function overdueAttempt(
  db: TestDatabase,
  session: { id: string; versionId: string },
  agoMs = 60_000,
) {
  const now = Date.now();
  return createAttempt(db.prisma, session, {
    startedAt: new Date(now - 1_800_000),
    deadlineAt: new Date(now - agoMs),
    maxScore: 5,
  });
}

describe('deadline scheduler: timers and lazy enforcement', () => {
  let db: TestDatabase;
  let t: TestApp;
  let url: string;
  let scheduler: DeadlineScheduler;

  beforeAll(async () => {
    db = await createTestDatabase();
    // The sweeper never runs during these tests, so only timers and requests submit.
    t = await createTestApp(db, {
      overrides: [
        { provide: SCHEDULER_OPTIONS, useValue: { sweepIntervalMs: HOUR_MS, retryMs: 200 } },
      ],
    });
    url = await listenTestApp(t);
    scheduler = t.app.get(DeadlineScheduler);
    await scheduler.whenRecovered();
  });
  afterEach(() => closeSockets());
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  it('submits a closed tab when its time is up, with no call from the browser', async () => {
    // The window closes in 3 s, so the deadline Start gives is then too.
    const s = await joined(t, db, {
      closesAt: new Date(Date.now() + 3_000),
      settings: NO_GRACE,
    });
    const socket = await connectSocket(url, s.token);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.answer.create({
      data: {
        attemptId,
        questionId: s.snapshot.questions[0]?.id ?? '',
        response: { optionId: 'o2' },
        clientSeq: 1,
      },
    });
    socket.close();

    const stored = await eventually(submittedAttempt(db, attemptId));

    expect(stored).toMatchObject({ submitReason: 'time_up' });
    expect(Number(stored.score)).toBe(2);
    expect(stored.submittedAt?.getTime()).toBeGreaterThanOrEqual(stored.deadlineAt?.getTime() ?? 0);
    const audit = await db.prisma.auditLog.findFirst({
      where: { action: 'attempt.submitted', targetId: attemptId },
    });
    expect(audit).toMatchObject({ actorType: 'system', actorId: null });
  });

  it('does not submit before deadline + grace', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    // Inside the grace: the timer fires, sees the time isn't up and leaves the attempt open.
    const deadlineAt = Date.now() - (GRACE_SEC * 1000) / 2;
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(deadlineAt) },
    });
    scheduler.armAttempt(attemptId, deadlineAt);

    await sleep(300);

    const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
    expect(stored.status).toBe('in_progress');
  });

  it('submits on GET /api/student/attempt once the deadline has passed', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(Date.now() - GRACE_SEC * 1000 - 1_000) },
    });

    const res = await t
      .http()
      .get('/api/student/attempt')
      .set('Authorization', `Bearer ${s.token}`)
      .expect(200);

    expect(studentAttemptSchema.parse(res.body).attempt.status).toBe('submitted');
    expect(await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({
      status: 'submitted',
      submitReason: 'time_up',
    });
  });

  it('submits on attempt:watch once the deadline has passed', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(Date.now() - GRACE_SEC * 1000 - 1_000) },
    });

    const ack = await emitAck(await connectSocket(url, s.token), 'attempt:watch', { attemptId });

    expect(ack.ok && ack.data.status).toBe('submitted');
    expect(await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({
      status: 'submitted',
      submitReason: 'time_up',
    });
  });

  it('submits on a late answer:save, which is still refused', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(Date.now() - GRACE_SEC * 1000 - 1_000) },
    });

    const ack = await emitAck(await connectSocket(url, s.token), 'answer:save', {
      attemptId,
      questionId: s.snapshot.questions[0]?.id,
      response: { optionId: 'o2' },
      clientSeq: 1,
      timeSpentMs: 0,
    });

    expect(ack).toEqual({
      ok: false,
      error: { code: 'DEADLINE_PASSED', message: ERROR_MESSAGES.DEADLINE_PASSED },
    });
    expect(await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } })).toMatchObject({
      status: 'submitted',
      submitReason: 'time_up',
    });
    expect(await db.prisma.answer.count({ where: { attemptId } })).toBe(0);
  });

  it('submits on GET /api/student/attempt/result once the deadline has passed', async () => {
    const s = await joined(t, db);
    const attemptId = await startAttempt(t, s.token);
    await db.prisma.attempt.update({
      where: { id: attemptId },
      data: { deadlineAt: new Date(Date.now() - GRACE_SEC * 1000 - 1_000) },
    });

    const res = await t
      .http()
      .get('/api/student/attempt/result')
      .set('Authorization', `Bearer ${s.token}`)
      .expect(200);

    expect(res.body).toEqual({ attemptId, reason: 'time_up', score: 0, maxScore: 5, percent: 0 });
  });

  it('leaves an attempt of a paused session alone', async () => {
    const s = await joined(t, db, { pausedAt: new Date() });
    const attempt = await overdueAttempt(db, s.session);

    await scheduler.sweep();

    const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(stored.status).toBe('in_progress');
  });

  it('ends a scheduled session with window_closed when its window closes', async () => {
    const closesAt = new Date(Date.now() + 300);
    const { session } = await joined(t, db, { closesAt });

    scheduler.armWindowClose(session.id, closesAt.getTime());

    const ended = await eventually(() =>
      db.prisma.examSession.findFirst({ where: { id: session.id, state: 'ended' } }),
    );
    expect(ended).toMatchObject({ endedReason: 'window_closed', endedAt: closesAt });
  });

  it('tells the student, the watching teacher and the owner’s pages when a window closes', async () => {
    const closesAt = new Date(Date.now() + 3_000);
    const s = await joined(t, db, { closesAt });
    const { id: sessionId } = s.session;
    const token = t.app.get(TokensService).signAccess(s.teacher);
    const student = await connectSocket(url, s.token);
    const watching = await connectSocket(url, token);
    const elsewhere = await connectSocket(url, token);
    await emitAck(watching, 'live:watch', { sessionId });
    const heard = [record(student, 'session:ended'), record(watching, 'session:ended')];
    const changed = record(elsewhere, 'sessions:changed');

    const told = [waitFor(student, 'session:ended'), waitFor(watching, 'session:ended')];
    scheduler.armWindowClose(sessionId, closesAt.getTime());
    await Promise.all(told);
    // Closing again finds nothing to end and says nothing.
    expect(await t.app.get(SessionCommandsService).closeWindow(sessionId)).toBe(false);
    await sleep(200);

    for (const events of heard) {
      expect(events).toEqual([
        { sessionId, reason: 'window_closed', serverNow: expect.any(Number) },
      ]);
      expect(events[0]?.serverNow).toBeGreaterThanOrEqual(closesAt.getTime());
    }
    expect(changed).toEqual([{ sessionId }]);
    expect(
      await db.prisma.auditLog.findMany({
        where: { targetId: sessionId, action: 'session.ended' },
        select: { actorType: true, actorId: true, metadata: true },
      }),
    ).toEqual([{ actorType: 'system', actorId: null, metadata: { reason: 'window_closed' } }]);
  });

  it('still takes a last answer inside the grace after the window closed, and counts it', async () => {
    const closesAt = new Date(Date.now() + 3_000);
    const s = await joined(t, db, {
      closesAt,
      settings: { ...DEFAULT_SESSION_SETTINGS, graceSec: 2 },
    });
    const attemptId = await startAttempt(t, s.token);
    const socket = await connectSocket(url, s.token);
    const ended = waitFor(socket, 'session:ended');
    const submitted = waitFor(socket, 'attempt:submitted', undefined, 10_000);
    scheduler.armWindowClose(s.session.id, closesAt.getTime());

    await ended;
    const ack = await emitAck(socket, 'answer:save', {
      attemptId,
      questionId: s.snapshot.questions[0]?.id,
      response: { optionId: 'o2' },
      clientSeq: 1,
      timeSpentMs: 0,
    });

    expect(ack.ok).toBe(true);
    expect(await submitted).toMatchObject({ attemptId, reason: 'time_up', score: 2 });
  });

  it('closes the window on a later try when the first one fails', async () => {
    const closesAt = new Date(Date.now() + 300);
    const { session } = await joined(t, db, { closesAt });
    const transaction = jest
      .spyOn(t.app.get(PrismaService), 'transaction')
      .mockRejectedValueOnce(new Error('the database is asleep'));

    scheduler.armWindowClose(session.id, closesAt.getTime());
    const ended = await eventually(() =>
      db.prisma.examSession.findFirst({ where: { id: session.id, state: 'ended' } }),
    );
    const tries = transaction.mock.calls.length;
    transaction.mockRestore();

    expect(tries).toBe(2);
    expect(ended).toMatchObject({ endedReason: 'window_closed', endedAt: closesAt });
  });

  describe('results-ready email', () => {
    /** A scheduled exam whose window has just passed, with one attempt still open. */
    const justClosed = async (notifyResultsReady = true, started = true) => {
      const s = await joined(t, db, { closesAt: new Date(Date.now() - 1_000), state: 'open' });
      await db.prisma.user.update({ where: { id: s.teacher.id }, data: { notifyResultsReady } });
      if (started) await createAttempt(db.prisma, s.session);
      return s;
    };
    /** Runs `act`, then waits for all the work it gave the scheduler, the email included. */
    const settled = async <T>(act: () => Promise<T>): Promise<T> => {
      const track = jest.spyOn(scheduler, 'track');
      try {
        const result = await act();
        await Promise.allSettled(track.mock.results.map(({ value }) => value as Promise<unknown>));
        return result;
      } finally {
        track.mockRestore();
      }
    };
    const close = (sessionId: string) =>
      settled(() => t.app.get(SessionCommandsService).closeWindow(sessionId));

    it('is sent once when the window closes, with a link to the results', async () => {
      const { session, teacher, exam } = await justClosed();

      expect(await close(session.id)).toBe(true);
      expect(await close(session.id)).toBe(false);

      const emails = t.emails.to(teacher.email);
      expect(emails).toHaveLength(1);
      expect(emails[0]?.subject).toBe('Your results are ready');
      expect(emails[0]?.text).toContain(`${exam.title} has closed.`);
      expect(emails[0]?.text).toContain(`${t.env.APP_URL}/sessions/${session.id}/results`);
    });

    it('is not sent when the teacher turned it off', async () => {
      const { session, teacher } = await justClosed(false);

      expect(await close(session.id)).toBe(true);

      expect(t.emails.to(teacher.email)).toEqual([]);
    });

    it('is not sent when nobody started, even if someone joined', async () => {
      const { session, teacher } = await justClosed(true, false);

      expect(await close(session.id)).toBe(true);

      expect(t.emails.to(teacher.email)).toEqual([]);
    });

    it('is not sent when the teacher ends the exam early', async () => {
      const s = await joined(t, db);
      await startAttempt(t, s.token);

      await settled(() => t.app.get(SessionCommandsService).end(s.teacher.id, s.session.id));

      expect(
        await db.prisma.examSession.findUniqueOrThrow({ where: { id: s.session.id } }),
      ).toMatchObject({ state: 'ended', endedReason: 'teacher' });
      expect(t.emails.to(s.teacher.email)).toEqual([]);
    });
  });
});

describe('deadline scheduler: sweeper', () => {
  let db: TestDatabase;
  let t: TestApp;
  let scheduler: DeadlineScheduler;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [{ provide: SCHEDULER_OPTIONS, useValue: { sweepIntervalMs: 50 } }],
    });
    scheduler = t.app.get(DeadlineScheduler);
    await scheduler.whenRecovered();
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  it('submits an overdue attempt that has no timer, then stops when nothing is open', async () => {
    expect(scheduler.isSweeping()).toBe(false);
    const { session } = await createExamSession(db.prisma);
    const attempt = await overdueAttempt(db, session);

    scheduler.attemptOpened();
    expect(scheduler.isSweeping()).toBe(true);
    const stored = await eventually(submittedAttempt(db, attempt.id));

    expect(stored.submitReason).toBe('time_up');
    await eventually(async () => !scheduler.isSweeping());
    expect(scheduler.openAttempts).toBe(0);
  });
});

describe('deadline scheduler: boot recovery', () => {
  let db: TestDatabase;
  let t: TestApp | undefined;

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
    await db.close();
  });

  it('submits overdue attempts, arms the others and ends windows that closed', async () => {
    // Written while the API was down.
    const closed = await createExamSession(db.prisma, {
      opensAt: new Date(Date.now() - 3 * HOUR_MS),
      closesAt: new Date(Date.now() - HOUR_MS),
      state: 'open',
    });
    const overdue = await overdueAttempt(db, closed.session, HOUR_MS);
    const [mcq] = closed.snapshot.questions;
    await db.prisma.answer.create({
      data: {
        attemptId: overdue.id,
        questionId: mcq?.id ?? '',
        response: { optionId: 'o2' },
        clientSeq: 1,
      },
    });
    const open = await createExamSession(db.prisma, { settings: NO_GRACE });
    const upcoming = await createAttempt(db.prisma, open.session, {
      startedAt: new Date(),
      deadlineAt: new Date(Date.now() + 1_500),
      maxScore: 5,
    });
    // Never started properly: no deadline, so nothing to enforce.
    const undated = await createAttempt(db.prisma, open.session);

    t = await createTestApp(db);
    const scheduler = t.app.get(DeadlineScheduler);
    await scheduler.whenRecovered();

    const recovered = await db.prisma.attempt.findUniqueOrThrow({ where: { id: overdue.id } });
    expect(recovered).toMatchObject({ status: 'submitted', submitReason: 'time_up' });
    expect(Number(recovered.score)).toBe(2);
    expect(
      await db.prisma.examSession.findUniqueOrThrow({ where: { id: closed.session.id } }),
    ).toMatchObject({
      state: 'ended',
      endedReason: 'window_closed',
      endedAt: closed.session.closesAt,
    });
    expect(
      await db.prisma.examSession.findUniqueOrThrow({ where: { id: open.session.id } }),
    ).toMatchObject({ state: 'scheduled', endedReason: null });
    expect(scheduler.openAttempts).toBe(1);

    const armed = await eventually(submittedAttempt(db, upcoming.id));
    expect(armed.submitReason).toBe('time_up');
    expect(scheduler.openAttempts).toBe(0);
    expect(scheduler.isSweeping()).toBe(false);
    expect(await db.prisma.attempt.findUniqueOrThrow({ where: { id: undated.id } })).toMatchObject({
      status: 'in_progress',
    });
  });

  it('emails the owner of a window that closed while the API was down', async () => {
    const { session, teacher } = await createExamSession(db.prisma, {
      opensAt: new Date(Date.now() - 3 * HOUR_MS),
      closesAt: new Date(Date.now() - HOUR_MS),
      state: 'open',
    });
    await overdueAttempt(db, session, HOUR_MS);

    const booted = await createTestApp(db);
    try {
      await booted.app.get(DeadlineScheduler).whenRecovered();
      const email = await booted.emails.waitFor(teacher.email);

      expect(email.subject).toBe('Your results are ready');
      expect(email.text).toContain(`/sessions/${session.id}/results`);
    } finally {
      await booted.close();
    }
    expect(booted.emails.to(teacher.email)).toHaveLength(1);
  });
});
