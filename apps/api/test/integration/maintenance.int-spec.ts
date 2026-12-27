import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { AuditService } from '../../src/modules/audit/audit.service';
import { TokensService } from '../../src/modules/auth/tokens';
import {
  MAINTENANCE_OPTIONS,
  type MaintenanceOptions,
  MaintenanceService,
} from '../../src/modules/maintenance/maintenance.service';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import {
  createAttempt,
  createHistory,
  createParticipant,
  createSession,
  createTeacher,
} from '../support/factories';

const HOUR_MS = 3_600_000;
const NOW = new Date('2026-12-27T12:00:00.000Z');
const before = (ms: number) => new Date(NOW.getTime() - ms);
const EXPIRED = before(1);
const VALID = before(-1);
/** The free plan keeps 12 months. */
const ELEVEN_MONTHS_AGO = new Date('2026-01-27T12:00:00.000Z');
const TWELVE_MONTHS_AGO = new Date('2025-12-27T12:00:00.000Z');
const OLD = new Date(TWELVE_MONTHS_AGO.getTime() - 1);

describe('MaintenanceService', () => {
  let db: TestDatabase;

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await db.close();
  });

  const cleanUp = async (options: MaintenanceOptions = {}) => {
    const service = new MaintenanceService(db.prisma, new AuditService(), {
      now: () => NOW.getTime(),
      ...options,
    });
    service.onApplicationBootstrap();
    await service.whenIdle();
  };

  const refreshToken = (userId: string, expiresAt: Date) =>
    db.prisma.refreshToken.create({
      data: {
        userId,
        familyId: randomUUID(),
        tokenHash: randomUUID(),
        persistent: true,
        expiresAt,
      },
    });
  const emailCode = (userId: string, expiresAt: Date) =>
    db.prisma.emailCode.create({
      data: { userId, purpose: 'verify_email', codeHash: randomUUID(), expiresAt },
    });
  const passwordReset = (userId: string, expiresAt: Date) =>
    db.prisma.passwordReset.create({ data: { userId, tokenHash: randomUUID(), expiresAt } });
  const auditLog = (at: Date) =>
    db.prisma.auditLog.create({
      data: {
        actorType: 'system',
        action: 'session.ended',
        targetType: 'session',
        targetId: randomUUID(),
        at,
      },
    });

  const ids = (rows: { id: string }[]) => rows.map(({ id }) => id).sort();
  const select = { id: true } as const;

  it('deletes only expired tokens, codes and reset links', async () => {
    const { id } = await createTeacher(db.prisma);
    const kept = {
      token: await refreshToken(id, VALID),
      code: await emailCode(id, VALID),
      reset: await passwordReset(id, VALID),
    };
    for (const expiresAt of [EXPIRED, NOW]) {
      await refreshToken(id, expiresAt);
      await emailCode(id, expiresAt);
      await passwordReset(id, expiresAt);
    }

    await cleanUp();

    expect(await db.prisma.refreshToken.findMany({ select })).toEqual([{ id: kept.token.id }]);
    expect(await db.prisma.emailCode.findMany({ select })).toEqual([{ id: kept.code.id }]);
    expect(await db.prisma.passwordReset.findMany({ select })).toEqual([{ id: kept.reset.id }]);
    expect(await db.prisma.user.count()).toBe(1);
  });

  it('deletes only audit rows older than 12 months', async () => {
    await auditLog(OLD);
    const kept = [await auditLog(TWELVE_MONTHS_AGO), await auditLog(ELEVEN_MONTHS_AGO)];

    await cleanUp();

    expect(ids(await db.prisma.auditLog.findMany({ select }))).toEqual(ids(kept));
  });

  it('deletes at most one batch per table, the oldest first', async () => {
    const { teacher, version } = await createHistory(db.prisma);
    for (const hours of [1, 3, 2]) {
      await refreshToken(teacher.id, before(hours * HOUR_MS));
      await emailCode(teacher.id, before(hours * HOUR_MS));
      await passwordReset(teacher.id, before(hours * HOUR_MS));
      await auditLog(new Date(OLD.getTime() - hours * HOUR_MS));
      await createSession(db.prisma, version, {
        state: 'ended',
        endedAt: new Date(OLD.getTime() - hours * HOUR_MS),
      });
    }

    await cleanUp({ batchSize: 2, historyBatchSize: 1 });

    const newest = before(HOUR_MS);
    const expiry = { select: { expiresAt: true } } as const;
    expect(await db.prisma.refreshToken.findMany(expiry)).toEqual([{ expiresAt: newest }]);
    expect(await db.prisma.emailCode.findMany(expiry)).toEqual([{ expiresAt: newest }]);
    expect(await db.prisma.passwordReset.findMany(expiry)).toEqual([{ expiresAt: newest }]);
    expect(await db.prisma.auditLog.findMany({ select: { at: true } })).toEqual([
      { at: new Date(OLD.getTime() - HOUR_MS) },
    ]);
    const ended = await db.prisma.examSession.findMany({
      where: { state: 'ended' },
      orderBy: { endedAt: 'asc' },
      select: { endedAt: true },
    });
    expect(ended).toEqual([
      { endedAt: new Date(OLD.getTime() - 2 * HOUR_MS) },
      { endedAt: new Date(OLD.getTime() - HOUR_MS) },
    ]);
  });

  it('deletes an old session with everything in it, and keeps the exam and its version', async () => {
    const { exam, version, session, attempt } = await createHistory(db.prisma);
    await db.prisma.examSession.update({
      where: { id: session.id },
      data: { state: 'ended', endedAt: OLD },
    });
    await db.prisma.integrityEvent.create({
      data: { attemptId: attempt.id, type: 'tab_hidden', at: OLD },
    });
    await db.prisma.sessionStats.create({
      data: { sessionId: session.id, computedAt: OLD, data: {} },
    });
    await createParticipant(db.prisma, session.id);

    await cleanUp();

    expect(
      await Promise.all([
        db.prisma.examSession.count(),
        db.prisma.participant.count(),
        db.prisma.attempt.count(),
        db.prisma.answer.count(),
        db.prisma.integrityEvent.count(),
        db.prisma.sessionStats.count(),
      ]),
    ).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await db.prisma.examVersion.findMany()).toEqual([version]);
    expect(await db.prisma.exam.findUnique({ where: { id: exam.id } })).toMatchObject({
      currentVersionId: version.id,
    });
  });

  it('keeps newer history and every session that has not ended', async () => {
    const { version, session: lobby } = await createHistory(db.prisma);
    const old = { createdAt: OLD, startedAt: OLD, opensAt: OLD, closesAt: OLD };
    const kept = [
      lobby,
      await createSession(db.prisma, version, { state: 'ended', endedAt: ELEVEN_MONTHS_AGO }),
      await createSession(db.prisma, version, { state: 'ended', endedAt: TWELVE_MONTHS_AGO }),
      await createSession(db.prisma, version, { ...old, state: 'running' }),
      await createSession(db.prisma, version, { ...old, state: 'paused' }),
      await createSession(db.prisma, version, { ...old, state: 'open', mode: 'scheduled' }),
    ];
    for (const session of kept.slice(1)) await createAttempt(db.prisma, session);

    await cleanUp();

    expect(ids(await db.prisma.examSession.findMany({ select }))).toEqual(ids(kept));
    expect(await db.prisma.attempt.count()).toBe(kept.length);
  });

  it('carries on when one step fails', async () => {
    const { teacher, session } = await createHistory(db.prisma);
    await refreshToken(teacher.id, EXPIRED);
    await emailCode(teacher.id, EXPIRED);
    await passwordReset(teacher.id, EXPIRED);
    await auditLog(OLD);
    await db.prisma.examSession.update({
      where: { id: session.id },
      data: { state: 'ended', endedAt: OLD },
    });
    // Deleting a code fails, as a real database error would.
    await db.prisma.$executeRaw`
      CREATE FUNCTION fail_delete() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'no'; END; $$`;
    await db.prisma.$executeRaw`
      CREATE TRIGGER fail_delete BEFORE DELETE ON email_codes
      FOR EACH ROW EXECUTE FUNCTION fail_delete()`;

    await cleanUp();

    expect(
      await Promise.all([
        db.prisma.refreshToken.count(),
        db.prisma.emailCode.count(),
        db.prisma.passwordReset.count(),
        db.prisma.examSession.count(),
        db.prisma.auditLog.count(),
      ]),
    ).toEqual([0, 1, 0, 0, 0]);
  });

  describe('in the app', () => {
    let t: TestApp;
    let maintenance: MaintenanceService;
    /** What the clock adds to the real time. */
    let ahead: number;

    beforeEach(async () => {
      ahead = 0;
      t = await createTestApp(db, {
        overrides: [{ provide: MAINTENANCE_OPTIONS, useValue: { now: () => Date.now() + ahead } }],
      });
      maintenance = t.app.get(MaintenanceService);
      await maintenance.whenIdle();
    });
    afterEach(() => t.close());

    /** The client can have the answer just before the server's `finish` event. */
    const settled = async () => {
      await sleep(100);
      await maintenance.whenIdle();
    };
    /** An expired token: gone once a cleanup ran. */
    const leaveToken = async () => {
      const { id } = await createTeacher(db.prisma);
      await refreshToken(id, new Date(Date.now() - 1));
    };
    const tokens = () => db.prisma.refreshToken.count();
    const dashboard = async () => {
      const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
      const token = t.app.get(TokensService).signAccess(teacher);
      await t
        .http()
        .get('/api/dashboard/stats')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    };

    it('cleans up on the first real request after 6 hours, never for health or refused ones', async () => {
      const started = jest.spyOn(maintenance as unknown as { run: () => Promise<void> }, 'run');
      await leaveToken();

      await dashboard();
      await settled();
      expect(started).not.toHaveBeenCalled();

      ahead = 6 * HOUR_MS;
      await t.http().get('/api/health').expect(200);
      await t.http().get('/api/health/ready').expect(200);
      await t.http().get('/api/dashboard/stats').expect(401);
      await t.http().get('/api/nope').expect(404);
      await settled();
      expect(started).not.toHaveBeenCalled();
      expect(await tokens()).toBe(1);

      await dashboard();
      await settled();
      expect(started).toHaveBeenCalledTimes(1);
      expect(await tokens()).toBe(0);

      await dashboard();
      await settled();
      expect(started).toHaveBeenCalledTimes(1);
    });

    it('cleans up on boot', async () => {
      await leaveToken();
      const second = await createTestApp(db, {
        overrides: [{ provide: MAINTENANCE_OPTIONS, useValue: {} }],
      });
      await second.app.get(MaintenanceService).whenIdle();
      await second.close();
      expect(await tokens()).toBe(0);
    });

    it('is off in other tests', async () => {
      await leaveToken();
      const other = await createTestApp(db);
      await other.app.get(MaintenanceService).whenIdle();
      await other.close();
      expect(await tokens()).toBe(1);
    });
  });
});
