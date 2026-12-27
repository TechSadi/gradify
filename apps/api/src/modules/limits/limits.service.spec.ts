import { PLANS } from '@gradify/shared';
import type { PrismaService, Tx } from '../../prisma/prisma.service';
import { LimitsService, usagePeriod } from './limits.service';

const USER = '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e';
const MB = 1024 * 1024;

/** A database holding one free teacher whose counters add up to `storedBytes`, `expiredBytes` of them gone. */
function fakeDb(storedBytes: bigint | null = 0n, expiredBytes: number | null = null) {
  return {
    user: { findUnique: jest.fn().mockResolvedValue({ plan: 'free' }) },
    usageCounter: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { storageBytes: storedBytes } }),
      upsert: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    importJob: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { fileSize: expiredBytes } }),
    },
  };
}

const service = (db: ReturnType<typeof fakeDb>) =>
  new LimitsService(db as unknown as PrismaService);

describe('LimitsService', () => {
  describe('check', () => {
    it('allows a file up to the plan’s upload size', async () => {
      const db = fakeDb();

      await expect(
        service(db).check(USER, 'uploadMaxBytes', PLANS.free.uploadMaxBytes),
      ).resolves.toBeUndefined();
      await expect(
        service(db).check(USER, 'uploadMaxBytes', PLANS.free.uploadMaxBytes + 1),
      ).rejects.toMatchObject({ code: 'LIMIT_REACHED', details: { limit: 'uploadMaxBytes' } });
    });

    it('adds up storage across every period, since it isn’t monthly', async () => {
      const db = fakeDb(BigInt(490 * MB));

      await expect(service(db).check(USER, 'storageBytes', 10 * MB)).resolves.toBeUndefined();
      await expect(service(db).check(USER, 'storageBytes', 10 * MB + 1)).rejects.toMatchObject({
        code: 'LIMIT_REACHED',
        details: { limit: 'storageBytes' },
      });
      expect(db.usageCounter.aggregate).toHaveBeenCalledWith({
        where: { userId: USER },
        _sum: { storageBytes: true },
      });
    });

    it('frees the space of import files that the bucket has deleted after 30 days', async () => {
      const db = fakeDb(BigInt(500 * MB), 40 * MB);

      await expect(service(db).check(USER, 'storageBytes', 40 * MB)).resolves.toBeUndefined();
      await expect(service(db).check(USER, 'storageBytes', 40 * MB + 1)).rejects.toMatchObject({
        code: 'LIMIT_REACHED',
      });
    });

    it('counts a teacher without counters as having used nothing', async () => {
      await expect(
        service(fakeDb(null)).check(USER, 'storageBytes', PLANS.free.storageBytes),
      ).resolves.toBeUndefined();
    });

    it('refuses a teacher who no longer exists', async () => {
      const db = fakeDb();
      db.user.findUnique.mockResolvedValue(null);

      await expect(service(db).check(USER, 'storageBytes', 1)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
    });
  });

  describe('consume', () => {
    it('adds to the current UTC month’s row, inside the caller’s transaction', async () => {
      const db = fakeDb();
      const tx = fakeDb();
      const now = new Date('2026-12-31T23:59:59Z');

      await service(db).consume(tx as unknown as Tx, USER, 'storageBytes', 1_234, now);

      expect(db.usageCounter.upsert).not.toHaveBeenCalled();
      expect(tx.usageCounter.upsert).toHaveBeenCalledWith({
        where: { userId_period: { userId: USER, period: '2026-12' } },
        create: { userId: USER, period: '2026-12', storageBytes: 1_234n },
        update: { storageBytes: { increment: 1_234n } },
      });
    });
  });

  describe('ocrPages', () => {
    it('adds OCR pages as a whole number to the current month', async () => {
      const db = fakeDb();
      const now = new Date('2026-12-22T10:00:00Z');

      await service(db).consume(db as unknown as Tx, USER, 'ocrPages', 3, now);

      expect(db.usageCounter.upsert).toHaveBeenCalledWith({
        where: { userId_period: { userId: USER, period: '2026-12' } },
        create: { userId: USER, period: '2026-12', ocrPages: 3 },
        update: { ocrPages: { increment: 3 } },
      });
    });

    it('gives the OCR pages left this month on the teacher’s plan', async () => {
      const db = fakeDb();
      db.usageCounter.findUnique.mockResolvedValue({ ocrPages: 12 });
      const now = new Date('2026-12-22T10:00:00Z');

      await expect(service(db).remaining(USER, 'ocrPages', now)).resolves.toBe(
        PLANS.free.ocrPagesPerMonth - 12,
      );
      expect(db.usageCounter.findUnique).toHaveBeenCalledWith({
        where: { userId_period: { userId: USER, period: '2026-12' } },
        select: { ocrPages: true },
      });
    });

    it('gives the whole allowance when nothing was counted this month', async () => {
      await expect(service(fakeDb()).remaining(USER, 'ocrPages')).resolves.toBe(
        PLANS.free.ocrPagesPerMonth,
      );
    });

    it('never gives fewer than 0 pages', async () => {
      const db = fakeDb();
      db.usageCounter.findUnique.mockResolvedValue({ ocrPages: PLANS.free.ocrPagesPerMonth + 7 });

      await expect(service(db).remaining(USER, 'ocrPages')).resolves.toBe(0);
    });

    it('gives 0 for a teacher who no longer exists', async () => {
      const db = fakeDb();
      db.user.findUnique.mockResolvedValue(null);

      await expect(service(db).remaining(USER, 'ocrPages')).resolves.toBe(0);
    });
  });

  it('names periods by UTC month', () => {
    expect(usagePeriod(new Date('2027-01-01T00:30:00+01:00'))).toBe('2026-12');
    expect(usagePeriod(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01');
  });
});
