import { Logger } from '@nestjs/common';
import { AuditService } from '../../src/modules/audit/audit.service';
import { MaintenanceService } from '../../src/modules/maintenance/maintenance.service';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createHistory } from '../support/factories';

describe('append-only tables', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    Logger.overrideLogger(false);
    db = await createTestDatabase();
  });
  afterAll(() => db.close());

  const createLog = () =>
    db.prisma.auditLog.create({
      data: {
        actorType: 'teacher',
        actorId: '0197a000-0000-7000-8000-000000000001',
        action: 'exam.published',
        targetType: 'exam',
        targetId: '1',
        ip: '192.0.2.1',
        userAgent: 'Test',
      },
    });

  describe('exam_versions', () => {
    const update = { totalPoints: 99 };

    it('refuses UPDATE, DELETE and TRUNCATE', async () => {
      const { version } = await createHistory(db.prisma);
      const where = { id: version.id };

      await expect(db.prisma.examVersion.update({ where, data: update })).rejects.toThrow(
        'exam_versions is append-only: UPDATE is not allowed',
      );
      await expect(db.prisma.examVersion.delete({ where })).rejects.toThrow(
        'exam_versions is append-only: DELETE is not allowed',
      );
      await expect(db.prisma.$executeRaw`TRUNCATE exam_versions CASCADE`).rejects.toThrow(
        'exam_versions is append-only: TRUNCATE is not allowed',
      );
      expect(await db.prisma.examVersion.findUnique({ where })).toEqual(version);
    });

    it('refuses to delete a published exam or its teacher outside a purge', async () => {
      const { teacher, exam } = await createHistory(db.prisma);

      await expect(db.prisma.exam.delete({ where: { id: exam.id } })).rejects.toThrow(
        'append-only',
      );
      await expect(db.prisma.user.delete({ where: { id: teacher.id } })).rejects.toThrow(
        'append-only',
      );
    });

    it('never allows UPDATE, not even in a purge', async () => {
      const { version } = await createHistory(db.prisma);

      await expect(
        db.prisma.purge((tx) => tx.examVersion.update({ where: { id: version.id }, data: update })),
      ).rejects.toThrow('append-only');
    });
  });

  describe('audit_logs', () => {
    it('refuses UPDATE, DELETE and TRUNCATE', async () => {
      const log = await createLog();
      const where = { id: log.id };

      await expect(db.prisma.auditLog.update({ where, data: { actorId: null } })).rejects.toThrow(
        'audit_logs is append-only: UPDATE is not allowed',
      );
      await expect(db.prisma.auditLog.delete({ where })).rejects.toThrow(
        'audit_logs is append-only: DELETE is not allowed',
      );
      await expect(db.prisma.$executeRaw`TRUNCATE audit_logs`).rejects.toThrow(
        'audit_logs is append-only: TRUNCATE is not allowed',
      );
      expect(await db.prisma.auditLog.findUnique({ where })).toEqual(log);
    });

    it('lets a purge remove who did it, and nothing else', async () => {
      const log = await createLog();
      const where = { id: log.id };
      const anonymous = { actorId: null, ip: null, userAgent: null };

      const changed = await db.prisma.purge((tx) => tx.auditLog.update({ where, data: anonymous }));
      expect(changed).toEqual({ ...log, ...anonymous });

      for (const data of [
        { action: 'exam.deleted' },
        { metadata: { changed: true } },
        { actorId: '0197a000-0000-7000-8000-000000000002' },
      ]) {
        await expect(db.prisma.purge((tx) => tx.auditLog.update({ where, data }))).rejects.toThrow(
          'append-only',
        );
      }
    });

    it('lets a purge delete old rows', async () => {
      const { id } = await createLog();
      await db.prisma.purge((tx) => tx.auditLog.delete({ where: { id } }));
      expect(await db.prisma.auditLog.findUnique({ where: { id } })).toBeNull();
    });

    it('still refuses UPDATE and DELETE right after a cleanup', async () => {
      const kept = await createLog();
      const old = await db.prisma.auditLog.create({
        data: {
          actorType: 'system',
          action: 'exam.published',
          targetType: 'exam',
          targetId: '1',
          at: new Date('2020-01-01'),
        },
      });
      const maintenance = new MaintenanceService(db.prisma, new AuditService());
      maintenance.onApplicationBootstrap();
      await maintenance.whenIdle();
      expect(await db.prisma.auditLog.findUnique({ where: { id: old.id } })).toBeNull();

      // One more than the pool holds, so the connection that purged is used again.
      const where = { id: kept.id };
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          await expect(
            db.prisma.auditLog.update({ where, data: { actorId: null } }),
          ).rejects.toThrow('audit_logs is append-only: UPDATE is not allowed');
          await expect(db.prisma.auditLog.delete({ where })).rejects.toThrow(
            'audit_logs is append-only: DELETE is not allowed',
          );
        }),
      );
      expect(await db.prisma.auditLog.findUnique({ where })).toEqual(kept);
    });
  });

  describe('purge', () => {
    it('deletes a teacher with everything they own, and nobody else', async () => {
      const gone = await createHistory(db.prisma);
      const kept = await createHistory(db.prisma);

      await db.prisma.purge((tx) => tx.user.delete({ where: { id: gone.teacher.id } }));

      const left = (history: typeof gone) =>
        Promise.all([
          db.prisma.user.count({ where: { id: history.teacher.id } }),
          db.prisma.exam.count({ where: { id: history.exam.id } }),
          db.prisma.examVersion.count({ where: { id: history.version.id } }),
          db.prisma.examSession.count({ where: { id: history.session.id } }),
          db.prisma.participant.count({ where: { sessionId: history.session.id } }),
          db.prisma.attempt.count({ where: { id: history.attempt.id } }),
          db.prisma.answer.count({ where: { attemptId: history.attempt.id } }),
        ]);
      expect(await left(gone)).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(await left(kept)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    });

    it('ends with its transaction', async () => {
      const { exam, version, teacher } = await createHistory(db.prisma);
      // One more than the pool holds, so every connection that purged is used again.
      for (let i = 0; i < 6; i++) await db.prisma.purge((tx) => createExam(tx, teacher.id));

      await Promise.all(
        Array.from({ length: 6 }, () =>
          expect(db.prisma.examVersion.delete({ where: { id: version.id } })).rejects.toThrow(
            'append-only',
          ),
        ),
      );
      expect(await db.prisma.exam.count({ where: { id: exam.id } })).toBe(1);
    });
  });
});
