import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  ERROR_MESSAGES,
  INTEGRITY_MERGE_MS,
  INTEGRITY_RATE_LIMIT,
  type IntegrityEventType,
  MAX_INTEGRITY_EVENTS_PER_ATTEMPT,
  ROSTER_BATCH_MS,
  type SessionSettings,
  studentAttemptSchema,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { AttemptsService } from '../../src/modules/attempts/attempts.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { DEVICES_OPTIONS } from '../../src/modules/integrity/devices.service';
import { IntegrityService } from '../../src/modules/integrity/integrity.service';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createExamSession,
  createParticipant,
  DEFAULT_SESSION_SETTINGS,
} from '../support/factories';
import {
  type ClientSocket,
  closeSockets,
  connectSocket,
  emitAck,
  listenTestApp,
  record,
  waitFor,
} from '../support/socket';

/** Instead of a minute, so the tests can wait for it. */
const CONFIRM_MS = 600;
const PHONE = 'Mozilla/5.0 (iPhone)';
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0)';
const IP_A = '203.0.113.10';
const IP_B = '203.0.113.20';

const refused = (code: keyof typeof ERROR_MESSAGES) => ({
  ok: false,
  error: { code, message: ERROR_MESSAGES[code] },
});
const counted = (violationCount: number, autoSubmitted = false) => ({
  ok: true,
  data: { violationCount, autoSubmitted },
});
const IGNORED = { ok: true, data: { ignored: true } };

describe('monitoring (integrity:event and devices)', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  let url: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [{ provide: DEVICES_OPTIONS, useValue: { confirmMs: CONFIRM_MS } }],
    });
    tokens = t.app.get(TokensService);
    url = await listenTestApp(t);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    closeSockets();
  });
  afterAll(async () => {
    closeSockets();
    await t.close();
    await db.close();
  });

  /** A student who joined a scheduled, open session with these settings. */
  const joined = async (
    settings: Partial<SessionSettings> = {},
    data: Partial<Prisma.ExamSessionUncheckedCreateInput> = {},
  ) => {
    const exam = await createExamSession(db.prisma, {
      settings: { ...DEFAULT_SESSION_SETTINGS, ...settings },
      ...data,
    });
    const participant = await createParticipant(db.prisma, exam.session.id);
    const token = tokens.signStudent({
      participantId: participant.id,
      sessionId: exam.session.id,
      tokenHash: participant.tokenHash,
    });
    return { ...exam, participant, token };
  };

  const start = async (token: string): Promise<string> => {
    const res = await t
      .http()
      .post('/api/student/attempt/start')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    return studentAttemptSchema.parse(res.body).attempt.id;
  };

  /** A student taking the exam, with an open socket. */
  const taking = async (settings: Partial<SessionSettings> = {}) => {
    const s = await joined(settings);
    const attemptId = await start(s.token);
    const socket = await connectSocket(url, s.token);
    return { ...s, attemptId, socket };
  };

  const STRICT = { monitoring: 'strict' } as const;
  const T0 = Date.now();
  const send = (
    { socket, attemptId }: { socket: ClientSocket; attemptId: string },
    type: IntegrityEventType,
    at = T0,
    durationMs?: number,
  ) =>
    emitAck(socket, 'integrity:event', {
      attemptId,
      type,
      at,
      ...(durationMs === undefined ? {} : { durationMs }),
    });

  const rowsOf = (attemptId: string) =>
    db.prisma.integrityEvent.findMany({ where: { attemptId }, orderBy: { id: 'asc' } });
  const typesOf = async (attemptId: string) => (await rowsOf(attemptId)).map(({ type }) => type);
  const attemptOf = (id: string) => db.prisma.attempt.findUniqueOrThrow({ where: { id } });

  /** Waits until the attempt has `count` rows. */
  const untilRows = async (attemptId: string, count: number) => {
    for (let i = 0; i < 100; i++) {
      if ((await rowsOf(attemptId)).length >= count) return;
      await sleep(50);
    }
    throw new Error(`Still fewer than ${count} rows`);
  };

  describe('levels', () => {
    it('Off ignores every event and stores nothing', async () => {
      const s = await taking({ monitoring: 'off' });

      expect(await send(s, 'tab_hidden')).toEqual(IGNORED);
      expect(await send(s, 'copy_blocked')).toEqual(IGNORED);

      expect(await rowsOf(s.attemptId)).toEqual([]);
      expect((await attemptOf(s.attemptId)).violationCount).toBe(0);
    });

    it('Standard stores events, counts leaving only, and ignores full screen', async () => {
      const s = await taking();

      expect(await send(s, 'tab_hidden')).toEqual(counted(1));
      expect(await send(s, 'copy_blocked')).toEqual(counted(1));
      expect(await send(s, 'paste_blocked')).toEqual(counted(1));
      expect(await send(s, 'context_menu_blocked')).toEqual(counted(1));
      expect(await send(s, 'window_blur')).toEqual(counted(2));
      expect(await send(s, 'fullscreen_exit')).toEqual(IGNORED);
      expect(await send(s, 'fullscreen_unsupported')).toEqual(IGNORED);

      expect(await typesOf(s.attemptId)).toEqual([
        'tab_hidden',
        'copy_blocked',
        'paste_blocked',
        'context_menu_blocked',
        'window_blur',
      ]);
      expect((await attemptOf(s.attemptId)).violationCount).toBe(2);
    });

    it('Strict counts leaving full screen, and stores fullscreen_unsupported once', async () => {
      const s = await taking(STRICT);

      expect(await send(s, 'fullscreen_exit')).toEqual(counted(1));
      expect(await send(s, 'fullscreen_unsupported', T0)).toEqual(counted(1));
      expect(await send(s, 'fullscreen_unsupported', T0 + 60_000)).toEqual(counted(1));

      expect(await typesOf(s.attemptId)).toEqual(['fullscreen_exit', 'fullscreen_unsupported']);
    });

    it('stamps the server’s time and keeps the browser’s apart', async () => {
      const s = await taking();
      const before = Date.now();

      await send(s, 'tab_hidden', 1_000);

      const [row] = await rowsOf(s.attemptId);
      expect(row?.at.getTime()).toBeGreaterThanOrEqual(before);
      expect(row?.details).toEqual({ clientAt: 1_000 });
    });

    it('shows the flag to the watching teacher', async () => {
      const s = await taking();
      const owner = await connectSocket(url, tokens.signAccess(s.teacher));
      await emitAck(owner, 'live:watch', { sessionId: s.session.id });
      const update = waitFor(owner, 'roster:update', ({ rows }) =>
        rows.some(({ flagCount }) => flagCount === 1),
      );

      await send(s, 'tab_hidden');

      expect((await update).rows[0]).toMatchObject({
        participantId: s.participant.id,
        lastFlag: { type: 'tab_hidden' },
      });
    });
  });

  describe('the watching teacher', () => {
    /** The owner's socket, watching the session, and the student's row in its snapshot. */
    const watching = async (s: Awaited<ReturnType<typeof joined>>) => {
      const owner = await connectSocket(url, tokens.signAccess(s.teacher));
      const watch = async () => {
        const ack = await emitAck(owner, 'live:watch', { sessionId: s.session.id });
        if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
        return { counts: ack.data.counts, row: ack.data.roster[0] };
      };
      await watch();
      return { owner, watch };
    };
    /** Longer than a batch, so the next change doesn't wait for the previous one. */
    const quiet = () => sleep(ROSTER_BATCH_MS + 300);

    it('gets a flag within a second after a quiet second', async () => {
      const s = await taking();
      const { owner } = await watching(s);
      await quiet();
      const update = waitFor(owner, 'roster:update', ({ rows }) =>
        rows.some(({ flagCount }) => flagCount === 1),
      );

      const sentAt = Date.now();
      await send(s, 'tab_hidden');
      const { counts, rows } = await update;

      expect(Date.now() - sentAt).toBeLessThan(1_000);
      expect(rows).toMatchObject([
        { participantId: s.participant.id, lastFlag: { type: 'tab_hidden' } },
      ]);
      expect(counts.flagged).toBe(1);
    });

    it('gets another device live, as a flag that is not a violation', async () => {
      const s = await joined();
      const attemptId = await start(s.token);
      await connectSocket(url, s.token, { 'User-Agent': PHONE, 'X-Forwarded-For': IP_A });
      const { owner, watch } = await watching(s);
      const update = waitFor(owner, 'roster:update', ({ rows }) =>
        rows.some(({ flagCount }) => flagCount > 0),
      );

      await connectSocket(url, s.token, { 'User-Agent': LAPTOP, 'X-Forwarded-For': IP_B });

      const { counts, rows } = await update;
      const [device] = await rowsOf(attemptId);
      const expected = {
        participantId: s.participant.id,
        flagCount: 1,
        lastFlag: { type: 'multiple_devices', at: device?.at.getTime() },
        noFullscreen: false,
      };
      expect(rows).toMatchObject([expected]);
      expect(counts.flagged).toBe(1);
      expect(JSON.stringify(rows)).not.toMatch(/pairHash|difference|details/);
      expect(await watch()).toMatchObject({ counts: { flagged: 1 }, row: expected });
      expect((await attemptOf(attemptId)).violationCount).toBe(0);
    });

    it('keeps showing the last flag after a blocked paste', async () => {
      const s = await taking();
      const { owner, watch } = await watching(s);
      await send(s, 'tab_hidden');
      const [flag] = await rowsOf(s.attemptId);
      await quiet();
      const update = waitFor(owner, 'roster:update');

      await send(s, 'paste_blocked');

      const expected = {
        flagCount: 1,
        lastFlag: { type: 'tab_hidden', at: flag?.at.getTime() },
      };
      expect((await update).rows).toMatchObject([expected]);
      expect((await watch()).row).toMatchObject(expected);
      expect(await typesOf(s.attemptId)).toEqual(['tab_hidden', 'paste_blocked']);
    });

    it('shows no flag for blocked actions alone', async () => {
      const s = await taking();
      const { watch } = await watching(s);

      await send(s, 'copy_blocked');

      expect(await watch()).toMatchObject({
        counts: { flagged: 0 },
        row: { flagCount: 0, lastFlag: null, noFullscreen: false },
      });
    });

    it('gets a missing full screen live, and not as a flag', async () => {
      const s = await taking(STRICT);
      const { owner, watch } = await watching(s);
      const update = waitFor(owner, 'roster:update', ({ rows }) =>
        rows.some(({ noFullscreen }) => noFullscreen),
      );

      await send(s, 'fullscreen_unsupported');

      const expected = { flagCount: 0, lastFlag: null, noFullscreen: true };
      const { counts, rows } = await update;
      expect(rows).toMatchObject([expected]);
      expect(counts.flagged).toBe(0);
      expect(await watch()).toMatchObject({ counts: { flagged: 0 }, row: expected });
    });

    it('keeps each student’s flags on their own row', async () => {
      const s = await taking();
      const other = await createParticipant(db.prisma, s.session.id);
      await start(
        tokens.signStudent({
          participantId: other.id,
          sessionId: s.session.id,
          tokenHash: other.tokenHash,
        }),
      );
      const { owner } = await watching(s);

      await send(s, 'tab_hidden');

      const ack = await emitAck(owner, 'live:watch', { sessionId: s.session.id });
      if (!ack.ok) throw new Error(`Refused: ${ack.error.code}`);
      const flagsOf = (id: string) =>
        ack.data.roster.find(({ participantId }) => participantId === id);
      expect(flagsOf(s.participant.id)).toMatchObject({ flagCount: 1 });
      expect(flagsOf(other.id)).toMatchObject({ flagCount: 0, lastFlag: null });
      expect(ack.data.counts.flagged).toBe(1);
    });
  });

  describe('who and when', () => {
    it('answers NOT_FOUND for another student’s attempt, and stores nothing', async () => {
      const x = await taking();
      const y = await taking();

      expect(await send({ socket: y.socket, attemptId: x.attemptId }, 'tab_hidden')).toEqual(
        refused('NOT_FOUND'),
      );
      expect(await send({ socket: y.socket, attemptId: randomUUID() }, 'tab_hidden')).toEqual(
        refused('NOT_FOUND'),
      );

      expect(await rowsOf(x.attemptId)).toEqual([]);
    });

    it('answers ATTEMPT_SUBMITTED once submitted, with monitoring off too', async () => {
      for (const monitoring of ['standard', 'off'] as const) {
        const s = await taking({ monitoring });
        await t.app.get(AttemptsService).finalize(s.attemptId, 'student');

        expect(await send(s, 'tab_hidden')).toEqual(refused('ATTEMPT_SUBMITTED'));

        expect(await rowsOf(s.attemptId)).toEqual([]);
      }
    });

    it('ignores events while the exam is paused, and takes them after', async () => {
      const s = await taking();
      const pause = (pausedAt: Date | null) =>
        db.prisma.examSession.update({ where: { id: s.session.id }, data: { pausedAt } });
      await pause(new Date());

      expect(await send(s, 'tab_hidden')).toEqual(IGNORED);
      expect(await rowsOf(s.attemptId)).toEqual([]);

      await pause(null);
      expect(await send(s, 'tab_hidden')).toEqual(counted(1));
    });

    it('ignores events after the deadline, so they never submit as violations', async () => {
      const s = await taking({ ...STRICT, strictAutoSubmitAfter: 1 });
      await db.prisma.attempt.update({
        where: { id: s.attemptId },
        data: { deadlineAt: new Date(Date.now() - 1_000) },
      });

      expect(await send(s, 'tab_hidden')).toEqual(IGNORED);

      expect(await attemptOf(s.attemptId)).toMatchObject({
        status: 'in_progress',
        violationCount: 0,
      });
    });

    it('refuses types only the server records', async () => {
      const s = await taking();

      const ack = await send(s, 'multiple_devices');

      expect(ack).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
      expect(await rowsOf(s.attemptId)).toEqual([]);
    });
  });

  describe('returns and resends', () => {
    it('fills in the duration on return without counting again', async () => {
      const s = await taking();

      expect(await send(s, 'tab_hidden', T0)).toEqual(counted(1));
      expect(await send(s, 'tab_hidden', T0, 12_000)).toEqual(counted(1));

      expect(await rowsOf(s.attemptId)).toMatchObject([{ type: 'tab_hidden', durationMs: 12_000 }]);
    });

    it('keeps the longer duration when a resend arrives late', async () => {
      const s = await taking();
      await send(s, 'tab_hidden', T0, 12_000);

      await send(s, 'tab_hidden', T0);
      await send(s, 'tab_hidden', T0, 3_000);

      expect(await rowsOf(s.attemptId)).toMatchObject([{ durationMs: 12_000 }]);
      expect((await attemptOf(s.attemptId)).violationCount).toBe(1);
    });

    it('merges within 1 s by the browser’s times, not by when they arrive', async () => {
      const s = await taking();

      // Kept while offline: they arrive together but happened apart.
      expect(await send(s, 'tab_hidden', T0)).toEqual(counted(1));
      expect(await send(s, 'tab_hidden', T0 + INTEGRITY_MERGE_MS)).toEqual(counted(2));
      expect(await send(s, 'tab_hidden', T0 + 60_000)).toEqual(counted(3));
      expect(await send(s, 'tab_hidden', T0 + 60_000 + INTEGRITY_MERGE_MS - 1)).toEqual(counted(3));
      // Another type at the same time is another event.
      expect(await send(s, 'window_blur', T0)).toEqual(counted(4));

      expect(await rowsOf(s.attemptId)).toHaveLength(4);
    });

    it('counts one event once when it is sent several times at once', async () => {
      const s = await taking();

      const acks = await Promise.all(Array.from({ length: 5 }, () => send(s, 'tab_hidden')));

      expect(acks).toEqual(Array(5).fill(counted(1)));
      expect(await rowsOf(s.attemptId)).toHaveLength(1);
    });
  });

  it(`refuses event ${INTEGRITY_RATE_LIMIT.max + 1} within 10 s, and stores nothing for it`, async () => {
    const s = await taking();
    for (let i = 0; i < INTEGRITY_RATE_LIMIT.max; i++) {
      expect(await send(s, 'tab_hidden', T0 + i * 5_000)).toEqual(counted(i + 1));
    }

    const ack = await send(s, 'tab_hidden', T0 + 500_000);

    expect(ack).toEqual(refused('RATE_LIMITED'));
    expect(await rowsOf(s.attemptId)).toHaveLength(INTEGRITY_RATE_LIMIT.max);
    expect((await attemptOf(s.attemptId)).violationCount).toBe(INTEGRITY_RATE_LIMIT.max);
  });

  it('keeps counting past the row limit without storing more', async () => {
    const s = await taking();
    await db.prisma.integrityEvent.createMany({
      data: Array.from({ length: MAX_INTEGRITY_EVENTS_PER_ATTEMPT }, (_, i) => ({
        attemptId: s.attemptId,
        type: 'copy_blocked' as const,
        at: new Date(),
        details: { clientAt: T0 - (i + 1) * 5_000 },
      })),
    });

    expect(await send(s, 'tab_hidden', T0)).toEqual(counted(1));
    // Its return is still the same event.
    expect(await send(s, 'tab_hidden', T0, 9_000)).toEqual(counted(1));
    expect(await send(s, 'tab_hidden', T0 + 30_000)).toEqual(counted(2));
    expect(await send(s, 'copy_blocked', T0)).toEqual(counted(2));

    expect(await rowsOf(s.attemptId)).toHaveLength(MAX_INTEGRITY_EVENTS_PER_ATTEMPT);
    expect((await attemptOf(s.attemptId)).violationCount).toBe(2);
  });

  describe('Strict auto-submit', () => {
    it('submits on the Nth violation with reason violations', async () => {
      const s = await taking({ ...STRICT, strictAutoSubmitAfter: 2 });
      const submitted = waitFor(s.socket, 'attempt:submitted');

      expect(await send(s, 'tab_hidden')).toEqual(counted(1));
      expect(await send(s, 'copy_blocked')).toEqual(counted(1));
      expect((await attemptOf(s.attemptId)).status).toBe('in_progress');
      expect(await send(s, 'fullscreen_exit', T0 + 5_000)).toEqual(counted(2, true));

      expect(await submitted).toMatchObject({ attemptId: s.attemptId, reason: 'violations' });
      expect(await attemptOf(s.attemptId)).toMatchObject({
        status: 'submitted',
        submitReason: 'violations',
        violationCount: 2,
      });
      expect(await send(s, 'tab_hidden', T0 + 10_000)).toEqual(refused('ATTEMPT_SUBMITTED'));
    });

    it('never counts another device towards the limit', async () => {
      const s = await joined({ ...STRICT, strictAutoSubmitAfter: 2 });
      const attemptId = await start(s.token);
      await connectSocket(url, s.token, { 'User-Agent': PHONE });
      const socket = await connectSocket(url, s.token, { 'User-Agent': LAPTOP });
      await untilRows(attemptId, 1);
      const student = { socket, attemptId };

      // One device flag and one violation: two flags, but the limit looks at violations.
      expect(await send(student, 'tab_hidden')).toEqual(counted(1));
      expect(await typesOf(attemptId)).toEqual(['multiple_devices', 'tab_hidden']);
      expect((await attemptOf(attemptId)).status).toBe('in_progress');

      expect(await send(student, 'tab_hidden', T0 + 5_000)).toEqual(counted(2, true));
    });

    it('submits once when several violations arrive together', async () => {
      const s = await taking({ ...STRICT, strictAutoSubmitAfter: 3 });
      const events = record(s.socket, 'attempt:submitted');

      const acks = await Promise.all(
        Array.from({ length: 8 }, (_, i) => send(s, 'tab_hidden', T0 + i * 5_000)),
      );
      await sleep(200);

      for (const ack of acks) {
        const count = ack.ok && 'violationCount' in ack.data ? ack.data.violationCount : null;
        expect(ack).toEqual(
          count === null ? refused('ATTEMPT_SUBMITTED') : counted(count, count >= 3),
        );
      }
      expect(acks.filter(({ ok }) => ok).length).toBeGreaterThanOrEqual(3);
      expect(events).toHaveLength(1);
      expect(
        await db.prisma.auditLog.count({
          where: { action: 'attempt.submitted', targetId: s.attemptId },
        }),
      ).toBe(1);
    });

    it('finishes the submit on a resend if the server stopped before it', async () => {
      const s = await taking({ ...STRICT, strictAutoSubmitAfter: 1 });
      jest
        .spyOn(t.app.get(AttemptsService), 'finalize')
        .mockRejectedValueOnce(new Error('the server stopped'));

      expect(await send(s, 'tab_hidden')).toEqual(refused('INTERNAL_ERROR'));
      expect((await attemptOf(s.attemptId)).status).toBe('in_progress');

      expect(await send(s, 'tab_hidden')).toEqual(counted(1, true));
      expect(await attemptOf(s.attemptId)).toMatchObject({
        submitReason: 'violations',
        violationCount: 1,
      });
    });

    it('says autoSubmitted: false when the student submitted first', async () => {
      const s = await taking({ ...STRICT, strictAutoSubmitAfter: 1 });
      const attempts = t.app.get(AttemptsService);
      const finalize = attempts.finalize.bind(attempts);
      jest.spyOn(attempts, 'finalize').mockImplementationOnce(async (id, reason, options) => {
        await finalize(id, 'student');
        return finalize(id, reason, options);
      });

      expect(await send(s, 'tab_hidden')).toEqual(counted(1, false));

      expect((await attemptOf(s.attemptId)).submitReason).toBe('student');
    });

    it.each([
      ['with no limit in Strict', { monitoring: 'strict', strictAutoSubmitAfter: null }],
      [
        'in Standard, even with a limit stored',
        { monitoring: 'standard', strictAutoSubmitAfter: 1 },
      ],
    ] as const)('never submits %s', async (_, settings) => {
      const s = await taking(settings);

      for (let i = 0; i < 6; i++) {
        expect(await send(s, 'tab_hidden', T0 + i * 5_000)).toEqual(counted(i + 1));
      }

      expect((await attemptOf(s.attemptId)).status).toBe('in_progress');
    });
  });

  describe('devices', () => {
    const headers = (userAgent: string, ip: string) => ({
      'User-Agent': userAgent,
      'X-Forwarded-For': ip,
    });
    const connect = (token: string, userAgent = PHONE, ip = IP_A) =>
      connectSocket(url, token, headers(userAgent, ip));

    /** A started attempt without a socket yet. */
    const started = async (settings: Partial<SessionSettings> = {}) => {
      const s = await joined(settings);
      return { ...s, attemptId: await start(s.token) };
    };

    it('logs another browser at once, without counting it or storing who it was', async () => {
      const s = await started();
      const phone = await connect(s.token, PHONE, IP_A);
      const laptop = await connect(s.token, LAPTOP, IP_B);

      await untilRows(s.attemptId, 1);

      const [row] = await rowsOf(s.attemptId);
      expect(row).toMatchObject({ type: 'multiple_devices' });
      expect(row?.details).toEqual({
        difference: 'user_agent',
        pairHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      expect((await attemptOf(s.attemptId)).violationCount).toBe(0);
      // Standard only logs it: both stay.
      expect([phone.connected, laptop.connected]).toEqual([true, true]);
    });

    it('logs a pair of devices once, however often they reconnect', async () => {
      const s = await started();
      await connect(s.token, PHONE);
      const laptop = await connect(s.token, LAPTOP);
      await untilRows(s.attemptId, 1);

      laptop.close();
      await sleep(100);
      await connect(s.token, LAPTOP);
      await sleep(300);

      expect(await typesOf(s.attemptId)).toEqual(['multiple_devices']);
    });

    it('logs another network once both sockets have stayed open', async () => {
      const s = await started();
      await connect(s.token, PHONE, IP_A);
      await connect(s.token, PHONE, IP_B);
      await sleep(CONFIRM_MS / 3);
      expect(await rowsOf(s.attemptId)).toEqual([]);

      await untilRows(s.attemptId, 1);

      expect((await rowsOf(s.attemptId))[0]?.details).toMatchObject({ difference: 'ip_address' });
    });

    it('does not log a phone that changed network and dropped its old socket', async () => {
      const s = await started();
      const old = await connect(s.token, PHONE, IP_A);
      await connect(s.token, PHONE, IP_B);
      old.close();
      await sleep(CONFIRM_MS * 2);

      expect(await rowsOf(s.attemptId)).toEqual([]);
    });

    it('logs nothing for two tabs of one browser, with Off, or before the attempt', async () => {
      const tabs = await started();
      await connect(tabs.token);
      await connect(tabs.token);
      const off = await started({ monitoring: 'off' });
      await connect(off.token, PHONE);
      await connect(off.token, LAPTOP);
      const waiting = await joined();
      await connect(waiting.token, PHONE);
      await connect(waiting.token, LAPTOP);
      await sleep(CONFIRM_MS * 1.5);

      expect(await rowsOf(tabs.attemptId)).toEqual([]);
      expect(await rowsOf(off.attemptId)).toEqual([]);
      const attemptId = await start(waiting.token);
      expect(await rowsOf(attemptId)).toEqual([]);
    });

    it('sees devices that connected before the attempt, when it is opened', async () => {
      const s = await joined();
      const phone = await connect(s.token, PHONE);
      await connect(s.token, LAPTOP);
      const attemptId = await start(s.token);

      await emitAck(phone, 'attempt:watch', { attemptId });

      await untilRows(attemptId, 1);
      expect(await typesOf(attemptId)).toEqual(['multiple_devices']);
    });

    it('waits for the resume to log a device that connected during a pause', async () => {
      const s = await started();
      const pause = (pausedAt: Date | null) =>
        db.prisma.examSession.update({ where: { id: s.session.id }, data: { pausedAt } });
      await pause(new Date());
      await connect(s.token, PHONE);
      await connect(s.token, LAPTOP);
      await sleep(CONFIRM_MS / 2);
      expect(await rowsOf(s.attemptId)).toEqual([]);

      await pause(null);

      await untilRows(s.attemptId, 1);
    });

    it('Strict tells the older connection and closes it, a second tab included', async () => {
      const s = await started(STRICT);
      const first = await connect(s.token);
      const replaced = waitFor(first, 'participant:replaced');
      const closed = new Promise<string>((resolve) => first.once('disconnect', resolve));

      const second = await connect(s.token);

      expect(await replaced).toEqual({});
      expect(await closed).toBe('io server disconnect');
      expect(second.connected).toBe(true);
      expect(await send({ socket: second, attemptId: s.attemptId }, 'tab_hidden')).toEqual(
        counted(1),
      );
      // Same browser: nothing to log. The token still works.
      expect(await typesOf(s.attemptId)).toEqual(['tab_hidden']);
    });

    it('Strict logs another browser and not another network', async () => {
      const s = await started(STRICT);
      await connect(s.token, PHONE, IP_A);
      await connect(s.token, PHONE, IP_B);
      await sleep(CONFIRM_MS * 1.5);
      expect(await rowsOf(s.attemptId)).toEqual([]);

      await connect(s.token, LAPTOP, IP_B);

      await untilRows(s.attemptId, 1);
      expect(await typesOf(s.attemptId)).toEqual(['multiple_devices']);
    });

    it('Strict leaves exactly one of several connecting at once', async () => {
      const s = await started(STRICT);

      const sockets = await Promise.all([connect(s.token), connect(s.token), connect(s.token)]);
      await sleep(400);

      expect(sockets.filter(({ connected }) => connected)).toHaveLength(1);
    });

    it('Strict closes the older of two lobby tabs once the exam is opened', async () => {
      const s = await joined(STRICT);
      const first = await connect(s.token);
      const second = await connect(s.token);
      const attemptId = await start(s.token);
      expect(first.connected).toBe(true);

      await emitAck(first, 'attempt:watch', { attemptId });
      await emitAck(second, 'attempt:watch', { attemptId });
      await sleep(300);

      expect([first.connected, second.connected]).toEqual([false, true]);
    });

    it('a failing check is logged and harms no one', async () => {
      const s = await started();
      const first = await connect(s.token, PHONE);
      jest
        .spyOn(t.app.get(IntegrityService), 'monitoredAttempt')
        .mockRejectedValueOnce(new Error('database down'));

      const second = await connect(s.token, LAPTOP);
      await sleep(200);

      expect([first.connected, second.connected]).toEqual([true, true]);
      expect(await rowsOf(s.attemptId)).toEqual([]);
    });
  });
});
