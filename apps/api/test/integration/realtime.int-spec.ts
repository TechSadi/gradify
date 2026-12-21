import { randomUUID } from 'node:crypto';
import {
  authResponseSchema,
  CLOCK_RATE_LIMIT,
  ERROR_MESSAGES,
  GRACE_SEC,
  MAX_SOCKETS_PER_STUDENT,
  MAX_SOCKETS_PER_TEACHER,
  studentAttemptSchema,
} from '@gradify/shared';
import jwt from 'jsonwebtoken';
import type { Prisma } from '../../src/generated/prisma/client';
import { AttemptsService } from '../../src/modules/attempts/attempts.service';
import { PasswordService } from '../../src/modules/auth/password';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExamSession, createParticipant, createTeacher } from '../support/factories';
import {
  closeSockets,
  connectSocket,
  emitAck,
  handshakeError,
  listenTestApp,
} from '../support/socket';

const refused = (code: keyof typeof ERROR_MESSAGES) => ({
  ok: false,
  error: { code, message: ERROR_MESSAGES[code] },
});

describe('realtime (Socket.IO)', () => {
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

  /** A student who joined a scheduled, open session, and their access token. */
  const student = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const exam = await createExamSession(db.prisma, data);
    const participant = await createParticipant(db.prisma, exam.session.id);
    const token = tokens.signStudent({
      participantId: participant.id,
      sessionId: exam.session.id,
      tokenHash: participant.tokenHash,
    });
    return { ...exam, participant, token };
  };

  /** A student who pressed Start, with their attempt as the REST API returned it. */
  const started = async (data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {}) => {
    const joined = await student(data);
    const res = await t
      .http()
      .post('/api/student/attempt/start')
      .set('Authorization', `Bearer ${joined.token}`)
      .expect(201);
    const body = studentAttemptSchema.parse(res.body);
    const [mcq, trueFalse, blank] = joined.snapshot.questions;
    if (!mcq || !trueFalse || !blank) throw new Error('The snapshot has three questions');
    return { ...joined, attemptId: body.attempt.id, mcq, trueFalse, blank };
  };

  const teacherToken = async (data: Partial<Prisma.UserUncheckedCreateInput> = {}) => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date(), ...data });
    return tokens.signAccess(teacher);
  };

  const answerOf = (attemptId: string, questionId: string) =>
    db.prisma.answer.findUnique({ where: { attemptId_questionId: { attemptId, questionId } } });

  describe('handshake', () => {
    it('refuses a socket without a token', async () => {
      expect(await handshakeError(url)).toEqual({
        code: 'UNAUTHENTICATED',
        message: ERROR_MESSAGES.UNAUTHENTICATED,
      });
      expect((await handshakeError(url, 42)).code).toBe('UNAUTHENTICATED');
    });

    it('refuses a bad token', async () => {
      const forged = jwt.sign({ typ: 'teacher', sv: 0 }, 'x'.repeat(64), { subject: randomUUID() });

      expect((await handshakeError(url, 'not-a-token')).code).toBe('UNAUTHENTICATED');
      expect((await handshakeError(url, forged)).code).toBe('UNAUTHENTICATED');
    });

    it('says TOKEN_EXPIRED for an expired token, so the client refreshes once', async () => {
      const { participant, session } = await student();
      const expired = jwt.sign(
        { typ: 'student', sid: session.id, ph: tokens.bindingOf(participant.tokenHash) },
        t.env.JWT_SECRET,
        { algorithm: 'HS256', subject: participant.id, expiresIn: -10 },
      );

      expect(await handshakeError(url, expired)).toEqual({
        code: 'TOKEN_EXPIRED',
        message: ERROR_MESSAGES.TOKEN_EXPIRED,
      });
    });

    it('refuses a participant who continued on another device', async () => {
      const { participant, token } = await student();
      await db.prisma.participant.update({
        where: { id: participant.id },
        data: { tokenHash: 'e'.repeat(64) },
      });

      expect((await handshakeError(url, token)).code).toBe('PARTICIPANT_REPLACED');
    });

    it('refuses a student more than 24 h after the session ended', async () => {
      const { token } = await student({
        state: 'ended',
        endedAt: new Date(Date.now() - 25 * 3_600_000),
      });

      expect((await handshakeError(url, token)).code).toBe('UNAUTHENTICATED');
    });

    it('lets a student in', async () => {
      const { token } = await student();

      const socket = await connectSocket(url, token);

      expect(socket.connected).toBe(true);
    });

    it('lets a verified teacher in, and refuses a teacher signed out everywhere', async () => {
      const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const token = tokens.signAccess(teacher);

      expect((await connectSocket(url, token)).connected).toBe(true);

      await db.prisma.user.update({
        where: { id: teacher.id },
        data: { sessionVersion: { increment: 1 } },
      });
      expect((await handshakeError(url, token)).code).toBe('UNAUTHENTICATED');
    });

    it('refuses a teacher whose email is not verified', async () => {
      const token = await teacherToken({ emailVerifiedAt: null });

      expect((await handshakeError(url, token)).code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('caps open sockets: 3 per student', async () => {
      const { token } = await student();
      const sockets = [];
      for (let i = 0; i < MAX_SOCKETS_PER_STUDENT; i++)
        sockets.push(await connectSocket(url, token));

      expect(await handshakeError(url, token)).toEqual({
        code: 'RATE_LIMITED',
        message: ERROR_MESSAGES.RATE_LIMITED,
      });

      // Closing a tab frees its place.
      sockets[0]?.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect((await connectSocket(url, token)).connected).toBe(true);
    });

    it('caps open sockets: 10 per teacher', async () => {
      const token = await teacherToken();
      for (let i = 0; i < MAX_SOCKETS_PER_TEACHER; i++) await connectSocket(url, token);

      expect((await handshakeError(url, token)).code).toBe('RATE_LIMITED');
    });
  });

  describe('a teacher whose sessions end', () => {
    const PASSWORD = 'violet tractor 42 umbrella';
    const NEW_PASSWORD = 'amber canoe 17 lantern';

    /** A teacher with an open socket, and a promise for the server closing it. */
    const connected = async () => {
      const teacher = await createTeacher(db.prisma, {
        emailVerifiedAt: new Date(),
        passwordHash: await new PasswordService().hash(PASSWORD),
      });
      const token = tokens.signAccess(teacher);
      const socket = await connectSocket(url, token);
      const closed = new Promise<string>((resolve) => socket.once('disconnect', resolve));
      return { teacher, token, socket, closed };
    };

    /** The socket is closed, its token is refused, and the other teacher notices nothing. */
    const expectClosed = async (
      { token, socket, closed }: Awaited<ReturnType<typeof connected>>,
      other: Awaited<ReturnType<typeof connected>>,
    ) => {
      expect(await closed).toBe('io server disconnect');
      expect(socket.connected).toBe(false);
      expect((await handshakeError(url, token)).code).toBe('UNAUTHENTICATED');
      expect((await emitAck(other.socket, 'clock:ping', { clientSentAt: 1 })).ok).toBe(true);
    };

    it('loses their open sockets on sign out of all devices', async () => {
      const teacher = await connected();
      const other = await connected();

      await t
        .http()
        .post('/api/auth/signout-all')
        .set('Authorization', `Bearer ${teacher.token}`)
        .expect(204);

      await expectClosed(teacher, other);
    });

    it('loses them on a password change, and connects again with the new token', async () => {
      const teacher = await connected();
      const other = await connected();

      const res = await t
        .http()
        .post('/api/auth/password/change')
        .set('Authorization', `Bearer ${teacher.token}`)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(200);

      await expectClosed(teacher, other);
      const { accessToken } = authResponseSchema.parse(res.body);
      expect((await connectSocket(url, accessToken)).connected).toBe(true);
    });

    it('loses them on a password reset', async () => {
      const teacher = await connected();
      const other = await connected();
      const { raw, hash } = tokens.newSecretToken();
      await db.prisma.passwordReset.create({
        data: {
          userId: teacher.teacher.id,
          tokenHash: hash,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });

      await t
        .http()
        .post('/api/auth/password/reset')
        .send({ token: raw, password: NEW_PASSWORD })
        .expect(204);

      await expectClosed(teacher, other);
    });

    it('loses them when the account is deleted', async () => {
      const teacher = await connected();
      const other = await connected();

      await t
        .http()
        .delete('/api/users/me')
        .set('Authorization', `Bearer ${teacher.token}`)
        .send({ confirmEmail: teacher.teacher.email, password: PASSWORD })
        .expect(204);

      await expectClosed(teacher, other);
    });
  });

  describe('clock:ping', () => {
    it('answers the server time, to a student or a teacher', async () => {
      const { token } = await student();
      const before = Date.now();

      const ack = await emitAck(await connectSocket(url, token), 'clock:ping', {
        clientSentAt: before,
      });
      const teacherAck = await emitAck(
        await connectSocket(url, await teacherToken()),
        'clock:ping',
        { clientSentAt: before },
      );

      expect(ack.ok && ack.data.serverNow).toBeGreaterThanOrEqual(before);
      expect(ack.ok && ack.data.serverNow).toBeLessThanOrEqual(Date.now());
      expect(teacherAck.ok).toBe(true);
    });

    it('is rate limited per identity, across tabs', async () => {
      const { token } = await student();
      const first = await connectSocket(url, token);
      const second = await connectSocket(url, token);

      const acks = [];
      for (let i = 0; i < CLOCK_RATE_LIMIT.max; i++) {
        acks.push(await emitAck(i % 2 ? first : second, 'clock:ping', { clientSentAt: 1 }));
      }
      const over = await emitAck(first, 'clock:ping', { clientSentAt: 1 });

      expect(acks.every(({ ok }) => ok)).toBe(true);
      expect(over).toEqual(refused('RATE_LIMITED'));
      // Another student has their own budget.
      const other = await connectSocket(url, (await student()).token);
      expect((await emitAck(other, 'clock:ping', { clientSentAt: 1 })).ok).toBe(true);
    });

    it('refuses an invalid payload, naming the problem', async () => {
      const socket = await connectSocket(url, (await student()).token);

      const ack = await emitAck(socket, 'clock:ping', { clientSentAt: 'now' });

      expect(ack.ok).toBe(false);
      expect(!ack.ok && ack.error.code).toBe('VALIDATION_ERROR');
      expect(!ack.ok && ack.error.message).toMatch(/^clientSentAt: /);
    });
  });

  describe('attempt:watch', () => {
    it('returns the stored status, the deadline and the server time', async () => {
      const { token, attemptId } = await started();
      const stored = await db.prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      const before = Date.now();

      const ack = await emitAck(await connectSocket(url, token), 'attempt:watch', { attemptId });

      expect(ack.ok).toBe(true);
      if (!ack.ok) return;
      expect(ack.data).toEqual({
        status: 'in_progress',
        deadlineAt: stored.deadlineAt?.getTime(),
        serverNow: expect.any(Number),
        sessionState: 'open',
        pausedAt: null,
      });
      expect(ack.data.serverNow).toBeGreaterThanOrEqual(before);
    });

    it('answers NOT_FOUND for another participant’s attempt', async () => {
      const x = await started();
      const y = await started();

      const ack = await emitAck(await connectSocket(url, y.token), 'attempt:watch', {
        attemptId: x.attemptId,
      });

      expect(ack).toEqual(refused('NOT_FOUND'));
    });

    it('is FORBIDDEN to a teacher, even the session’s owner', async () => {
      const { attemptId, teacher } = await started();
      const socket = await connectSocket(url, tokens.signAccess(teacher));

      expect(await emitAck(socket, 'attempt:watch', { attemptId })).toEqual(refused('FORBIDDEN'));
    });
  });

  describe('answer:save', () => {
    const save = (
      attemptId: string,
      questionId: string,
      response: unknown,
      clientSeq: number,
      timeSpentMs = 1_000,
    ) => ({ attemptId, questionId, response, clientSeq, timeSpentMs });

    it('saves an answer and acks when it was saved', async () => {
      const { token, attemptId, mcq } = await started();
      const socket = await connectSocket(url, token);
      const before = Date.now();

      const ack = await emitAck(
        socket,
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack.ok).toBe(true);
      if (!ack.ok) return;
      expect(ack.data).toEqual({ savedAt: expect.any(Number), clientSeq: 1, stale: false });
      expect(ack.data.savedAt).toBeGreaterThanOrEqual(before);
      const stored = await answerOf(attemptId, mcq.id);
      expect(stored).toMatchObject({
        response: { optionId: 'o2' },
        clientSeq: 1,
        timeSpentMs: 1_000,
      });
      expect(stored?.savedAt.getTime()).toBe(ack.data.savedAt);
    });

    it('overwrites with a newer clientSeq and adds up the time spent', async () => {
      const { token, attemptId, trueFalse } = await started();
      const socket = await connectSocket(url, token);
      await emitAck(
        socket,
        'answer:save',
        save(attemptId, trueFalse.id, { value: true }, 1, 2_000),
      );

      const ack = await emitAck(
        socket,
        'answer:save',
        save(attemptId, trueFalse.id, { value: false }, 2, 3_000),
      );

      expect(ack).toEqual({
        ok: true,
        data: expect.objectContaining({ clientSeq: 2, stale: false }),
      });
      expect(await answerOf(attemptId, trueFalse.id)).toMatchObject({
        response: { value: false },
        clientSeq: 2,
        timeSpentMs: 5_000,
      });
    });

    it('acks a stale clientSeq with stale: true and the stored save, and changes nothing', async () => {
      const { token, attemptId, mcq } = await started();
      const socket = await connectSocket(url, token);
      const newer = await emitAck(
        socket,
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o3' }, 5),
      );
      const before = await answerOf(attemptId, mcq.id);

      const same = await emitAck(
        socket,
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o1' }, 5),
      );
      const older = await emitAck(
        socket,
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o1' }, 4),
      );

      const stored = { savedAt: newer.ok ? newer.data.savedAt : 0, clientSeq: 5, stale: true };
      expect(same).toEqual({ ok: true, data: stored });
      expect(older).toEqual({ ok: true, data: stored });
      expect(await answerOf(attemptId, mcq.id)).toEqual(before);
    });

    it('stores an empty blank answer, so clearing still guards the clientSeq', async () => {
      const { token, attemptId, blank } = await started();
      const socket = await connectSocket(url, token);
      await emitAck(socket, 'answer:save', save(attemptId, blank.id, { text: '  queue ' }, 1));

      const cleared = await emitAck(
        socket,
        'answer:save',
        save(attemptId, blank.id, { text: '   ' }, 2),
      );
      const late = await emitAck(
        socket,
        'answer:save',
        save(attemptId, blank.id, { text: 'stack' }, 1),
      );

      expect(cleared.ok && cleared.data.stale).toBe(false);
      expect(late.ok && late.data.stale).toBe(true);
      expect(await answerOf(attemptId, blank.id)).toMatchObject({
        response: { text: '' },
        clientSeq: 2,
      });
    });

    it('takes a save inside the grace after the deadline', async () => {
      const { token, attemptId, mcq } = await started();
      await db.prisma.attempt.update({
        where: { id: attemptId },
        data: { deadlineAt: new Date(Date.now() - (GRACE_SEC * 1000) / 2) },
      });

      const ack = await emitAck(
        await connectSocket(url, token),
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack.ok).toBe(true);
    });

    it('refuses a save after deadline + grace, and stores nothing', async () => {
      const { token, attemptId, mcq } = await started();
      await db.prisma.attempt.update({
        where: { id: attemptId },
        data: { deadlineAt: new Date(Date.now() - GRACE_SEC * 1000 - 1_000) },
      });

      const ack = await emitAck(
        await connectSocket(url, token),
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('DEADLINE_PASSED'));
      expect(await answerOf(attemptId, mcq.id)).toBeNull();
    });

    it('refuses a save to a submitted attempt', async () => {
      const { token, attemptId, mcq } = await started();
      await db.prisma.attempt.update({
        where: { id: attemptId },
        data: { status: 'submitted', submittedAt: new Date(), submitReason: 'student' },
      });

      const ack = await emitAck(
        await connectSocket(url, token),
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('ATTEMPT_SUBMITTED'));
    });

    it('says ATTEMPT_SUBMITTED, not stale, when a finalize lands between the checks and the write', async () => {
      const { token, attemptId, mcq } = await started();
      const socket = await connectSocket(url, token);
      await emitAck(socket, 'answer:save', save(attemptId, mcq.id, { optionId: 'o3' }, 5));
      const service = t.app.get(AttemptsService) as unknown as {
        upsertAnswer: (...args: unknown[]) => Promise<unknown>;
      };
      const original = service.upsertAnswer.bind(service);
      const upsert = jest
        .spyOn(service, 'upsertAnswer')
        .mockImplementationOnce(async (...args: unknown[]) => {
          await db.prisma.attempt.update({
            where: { id: attemptId },
            data: { status: 'submitted', submittedAt: new Date(), submitReason: 'time_up' },
          });
          return original(...args);
        });

      try {
        const ack = await emitAck(
          socket,
          'answer:save',
          save(attemptId, mcq.id, { optionId: 'o1' }, 3),
        );

        expect(upsert).toHaveBeenCalledTimes(1);
        expect(ack).toEqual(refused('ATTEMPT_SUBMITTED'));
      } finally {
        upsert.mockRestore();
      }
    });

    it('refuses a save while the session is paused', async () => {
      const { token, attemptId, mcq, session } = await started();
      await db.prisma.examSession.update({
        where: { id: session.id },
        data: { pausedAt: new Date() },
      });

      const ack = await emitAck(
        await connectSocket(url, token),
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('SESSION_PAUSED'));
    });

    it('refuses a question that is not in the exam', async () => {
      const { token, attemptId } = await started();
      const other = await started();

      const ack = await emitAck(
        await connectSocket(url, token),
        'answer:save',
        save(attemptId, other.mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('QUESTION_NOT_IN_EXAM'));
    });

    it('refuses a response that does not fit the question', async () => {
      const { token, attemptId, mcq, trueFalse, blank } = await started();
      const socket = await connectSocket(url, token);

      const acks = [
        await emitAck(socket, 'answer:save', save(attemptId, mcq.id, { optionId: 'o9' }, 1)),
        await emitAck(socket, 'answer:save', save(attemptId, mcq.id, { value: true }, 2)),
        await emitAck(socket, 'answer:save', save(attemptId, trueFalse.id, { text: 'yes' }, 3)),
        await emitAck(socket, 'answer:save', save(attemptId, blank.id, { optionId: 'o1' }, 4)),
      ];

      expect(acks).toEqual(Array(4).fill(refused('RESPONSE_INVALID')));
      expect(await db.prisma.answer.count({ where: { attemptId } })).toBe(0);
    });

    it('refuses an invalid payload before anything else', async () => {
      const { token, attemptId, mcq } = await started();
      const socket = await connectSocket(url, token);

      const acks = await Promise.all([
        emitAck(socket, 'answer:save', save(attemptId, mcq.id, { optionId: 'o2' }, 0)),
        emitAck(socket, 'answer:save', save(attemptId, mcq.id, { text: 'x'.repeat(501) }, 1)),
        emitAck(socket, 'answer:save', {
          ...save(attemptId, mcq.id, { value: true }, 1),
          score: 2,
        }),
        emitAck(socket, 'answer:save', save('nope', mcq.id, { value: true }, 1)),
      ]);

      for (const ack of acks) expect(!ack.ok && ack.error.code).toBe('VALIDATION_ERROR');
    });

    it('does not let student X save to student Y’s attempt', async () => {
      const x = await started();
      const y = await started({});
      const xSocket = await connectSocket(url, x.token);

      const ack = await emitAck(
        xSocket,
        'answer:save',
        save(y.attemptId, y.mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('NOT_FOUND'));
      expect(await db.prisma.answer.count({ where: { attemptId: y.attemptId } })).toBe(0);
    });

    it('does not let student X save to another attempt in the same session', async () => {
      const x = await started();
      const y = await createParticipant(db.prisma, x.session.id);
      const yToken = tokens.signStudent({
        participantId: y.id,
        sessionId: x.session.id,
        tokenHash: y.tokenHash,
      });
      const ySocket = await connectSocket(url, yToken);

      const ack = await emitAck(
        ySocket,
        'answer:save',
        save(x.attemptId, x.mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('NOT_FOUND'));
      expect(await answerOf(x.attemptId, x.mcq.id)).toBeNull();
    });

    it('is FORBIDDEN to a teacher, even the session’s owner', async () => {
      const { attemptId, mcq, teacher } = await started();
      const socket = await connectSocket(url, tokens.signAccess(teacher));

      const ack = await emitAck(
        socket,
        'answer:save',
        save(attemptId, mcq.id, { optionId: 'o2' }, 1),
      );

      expect(ack).toEqual(refused('FORBIDDEN'));
      expect(await answerOf(attemptId, mcq.id)).toBeNull();
    });
  });
});
