import {
  IMPORT_MAX_BYTES,
  importJobViewSchema,
  importUploadUrlResponseSchema,
  PLANS,
} from '@gradify/shared';
import { uuidv7 } from '../../src/lib/ids';
import { STORAGE_TOKEN } from '../../src/lib/storage/storage.service';
import { LimitsService } from '../../src/modules/limits/limits.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { JOB_QUEUE, type JobQueue } from '../../src/modules/jobs/jobQueue';
import { StorageCleanup } from '../../src/modules/users/storageCleanup';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createTeacher } from '../support/factories';
import { FakeStorage } from '../support/fakeStorage';
import { minimalDocx, minimalPdf } from '../support/zip';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const UNKNOWN_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';

describe('/api/imports', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  const storage = new FakeStorage();
  const queue: JobQueue & { wakes: number } = {
    wakes: 0,
    wake() {
      this.wakes++;
    },
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [
        { provide: STORAGE_TOKEN, useValue: storage },
        { provide: JOB_QUEUE, useValue: queue },
      ],
    });
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  /** A verified teacher with one exam, and a client signed in as them. */
  const signedIn = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id);
    const token = tokens.signAccess(teacher);
    const api = () => t.http().set('Authorization', `Bearer ${token}`);
    return { teacher, exam, api };
  };
  type Teacher = Awaited<ReturnType<typeof signedIn>>;

  const uploadUrl = (who: Teacher, body: Record<string, unknown> = {}) =>
    who
      .api()
      .post('/api/imports/upload-url')
      .send({
        examId: who.exam.id,
        fileName: 'Biology midterm.pdf',
        contentType: PDF,
        size: minimalPdf().length,
        ...body,
      });

  /** Asks for an upload URL, then stores `content` as the browser's PUT would. */
  const upload = async (who: Teacher, content: Buffer, contentType = PDF, fileName?: string) => {
    const name = fileName ?? (contentType === PDF ? 'Biology midterm.pdf' : 'Biology midterm.docx');
    const res = await uploadUrl(who, { contentType, fileName: name, size: content.length }).expect(
      200,
    );
    storage.put(res.body.key as string, content, contentType);
    return { key: res.body.key as string, name };
  };

  /** Someone else's key: create counts the call, then answers 404 before touching storage. */
  const FOREIGN_KEY = `imports/${UNKNOWN_ID}/${UNKNOWN_ID}/original.pdf`;

  const create = (who: Teacher, body: Record<string, unknown>) =>
    who
      .api()
      .post('/api/imports')
      .send({ examId: who.exam.id, ...body });

  /** One draft per entry, with those flags. */
  const addDrafts = (jobId: string, flags: string[][]) =>
    db.prisma.importDraft.createMany({
      data: flags.map((list, index) => ({
        jobId,
        position: index + 1,
        page: 1,
        rawText: 'Water is wet.',
        proposedType: 'true_false' as const,
        stem: 'Water is wet.',
        options: [true, false],
        confidence: 1,
        flags: list,
      })),
    });

  const storedBytes = async (userId: string) => {
    const { _sum } = await db.prisma.usageCounter.aggregate({
      where: { userId },
      _sum: { storageBytes: true },
    });
    return Number(_sum.storageBytes ?? 0n);
  };

  describe('POST /upload-url', () => {
    it('returns a 5-minute presigned PUT for a key under the teacher’s own prefix', async () => {
      const who = await signedIn();

      const res = await uploadUrl(who).expect(200);

      expect(importUploadUrlResponseSchema.parse(res.body)).toEqual(res.body);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.key).toMatch(
        new RegExp(`^imports/${who.teacher.id}/[0-9a-f-]{36}/original\\.pdf$`),
      );
      expect(res.body.headers).toEqual({
        'Content-Type': PDF,
        'Content-Length': String(minimalPdf().length),
      });
      expect(new URL(res.body.url).searchParams.get('X-Amz-SignedHeaders')).toContain(
        'content-length;content-type',
      );
      // Nothing is recorded until the file is checked.
      expect(await db.prisma.importJob.count({ where: { ownerId: who.teacher.id } })).toBe(0);
    });

    it('never puts the file name in the key', async () => {
      const who = await signedIn();

      const res = await uploadUrl(who, {
        fileName: '../../etc/passwd.docx',
        contentType: DOCX,
      }).expect(200);

      expect(res.body.key).toMatch(/\/original\.docx$/);
      expect(res.body.key).not.toContain('passwd');
    });

    it.each([
      ['a file over 20 MB', { size: IMPORT_MAX_BYTES + 1 }],
      ['another type', { contentType: 'text/plain', fileName: 'notes.txt' }],
      ['a name that does not match the type', { fileName: 'paper.docx' }],
    ])('refuses %s', async (_name, body) => {
      const who = await signedIn();

      const res = await uploadUrl(who, body).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('answers 404 for another teacher’s exam', async () => {
      const owner = await signedIn();
      const other = await signedIn();

      const res = await uploadUrl(other, { examId: owner.exam.id }).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      await uploadUrl(other, { examId: UNKNOWN_ID }).expect(404);
    });

    it('refuses an upload that would pass the storage limit', async () => {
      const who = await signedIn();
      await db.prisma.usageCounter.create({
        data: {
          userId: who.teacher.id,
          period: '2026-01',
          storageBytes: BigInt(PLANS.free.storageBytes - 100),
        },
      });

      const res = await uploadUrl(who, { size: 101 }).expect(403);

      expect(res.body.error).toMatchObject({
        code: 'LIMIT_REACHED',
        details: { limit: 'storageBytes' },
      });
      await uploadUrl(who, { size: 100 }).expect(200);
    });

    it('frees the space of files older than 30 days, and still balances when their exam goes', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      const { body: job } = await create(who, { key, name }).expect(201);
      const size = minimalPdf().length;
      // The job's own bytes and these fill the plan.
      await db.prisma.usageCounter.create({
        data: {
          userId: who.teacher.id,
          period: '2026-01',
          storageBytes: BigInt(PLANS.free.storageBytes - size),
        },
      });
      const setAge = (days: number) =>
        db.prisma.importJob.update({
          where: { id: job.id as string },
          data: { createdAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
        });
      // No file waits unclaimed, so only the counters and the job matter.
      await setAge(29);
      await uploadUrl(who, { size }).expect(403);
      await setAge(31);
      await uploadUrl(who, { size }).expect(200);
      await uploadUrl(who, { size: size + 1 }).expect(403);

      await who.api().delete(`/api/exams/${who.exam.id}`).expect(204);

      expect(await storedBytes(who.teacher.id)).toBe(PLANS.free.storageBytes - size);
    });

    it('counts uploads not yet imported against the storage limit', async () => {
      const who = await signedIn();
      await db.prisma.usageCounter.create({
        data: {
          userId: who.teacher.id,
          period: '2026-01',
          storageBytes: BigInt(PLANS.free.storageBytes - 150),
        },
      });
      // PUT, but POST /api/imports never called.
      await upload(who, Buffer.alloc(100, 1));

      const res = await uploadUrl(who, { size: 100 }).expect(403);

      expect(res.body.error).toMatchObject({
        code: 'LIMIT_REACHED',
        details: { limit: 'storageBytes' },
      });
      await uploadUrl(who, { size: 50 }).expect(200);
    });

    it('deletes every version of uploads never imported within the hour, and nothing else', async () => {
      const who = await signedIn();
      const other = await signedIn();
      const hoursAgo = (hours: number) => uuidv7(Date.now() - hours * 60 * 60 * 1000);
      const prefix = `imports/${who.teacher.id}`;
      const stale = `${prefix}/${hoursAgo(2)}/original.pdf`;
      storage.put(stale, minimalPdf(), PDF);
      storage.put(stale, minimalPdf(), PDF);
      const recent = `${prefix}/${uuidv7()}/original.pdf`;
      storage.put(recent, minimalPdf(), PDF);
      // An old upload that became a job, with a cached page: both stay.
      const { key, name } = await upload(who, minimalPdf());
      const job = (await create(who, { key, name }).expect(201)).body.id as string;
      const page = `${prefix}/${job}/pages/1.png`;
      storage.put(page, 'png');
      const othersStale = `imports/${other.teacher.id}/${hoursAgo(2)}/original.pdf`;
      storage.put(othersStale, minimalPdf(), PDF);

      await uploadUrl(who).expect(200);

      expect(storage.versionCount(stale)).toBe(0);
      expect(storage.versionCount(recent)).toBe(1);
      expect(storage.versionCount(key)).toBe(1);
      expect(storage.versionCount(page)).toBe(1);
      expect(storage.versionCount(othersStale)).toBe(1);
    });

    it('needs a signed-in teacher', async () => {
      await t.http().post('/api/imports/upload-url').send({}).expect(401);
    });
  });

  describe('POST /', () => {
    it('checks the uploaded PDF, queues a job and counts its bytes', async () => {
      const who = await signedIn();
      const content = minimalPdf();
      const { key, name } = await upload(who, content);
      const wakes = queue.wakes;

      const res = await create(who, { key, name }).expect(201);

      expect(importJobViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        examId: who.exam.id,
        fileName: name,
        fileSize: content.length,
        status: 'queued',
        stage: null,
        progress: 0,
        errorCode: null,
      });
      expect(JSON.stringify(res.body)).not.toContain(key);
      const job = await db.prisma.importJob.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(job).toMatchObject({
        ownerId: who.teacher.id,
        fileKey: key,
        mime: PDF,
        fileSize: content.length,
        status: 'queued',
      });
      expect(job.fileHash).toMatch(/^[0-9a-f]{64}$/);
      // The key's upload id is the job id (ARCHITECTURE: imports/<userId>/<jobId>/original.<ext>).
      expect(key).toContain(`/${job.id}/`);
      expect(await storedBytes(who.teacher.id)).toBe(content.length);
      expect(queue.wakes).toBe(wakes + 1);
      expect(storage.versionCount(key)).toBe(1);
    });

    it('accepts a Word document', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalDocx(), DOCX);

      const res = await create(who, { key, name }).expect(201);

      expect(res.body.status).toBe('queued');
      expect(
        (await db.prisma.importJob.findUniqueOrThrow({ where: { id: res.body.id } })).mime,
      ).toBe(DOCX);
    });

    it('refuses wrong magic bytes and deletes every version of the file', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, Buffer.from('just some text, renamed to .pdf'));
      storage.hide(key);
      storage.put(key, Buffer.from('MZ not a pdf either'), PDF);

      const res = await create(who, { key, name }).expect(400);

      expect(res.body.error.code).toBe('IMPORT_FILE_INVALID');
      expect(storage.versionCount(key)).toBe(0);
      expect(await db.prisma.importJob.count({ where: { ownerId: who.teacher.id } })).toBe(0);
      expect(await storedBytes(who.teacher.id)).toBe(0);
    });

    it('refuses a Word document with macros and deletes it', async () => {
      const who = await signedIn();
      const docm = minimalDocx([{ name: 'word/vbaProject.bin', data: 'macro' }]);
      const { key, name } = await upload(who, docm, DOCX);

      const res = await create(who, { key, name }).expect(400);

      expect(res.body.error.code).toBe('IMPORT_FILE_INVALID');
      expect(storage.versionCount(key)).toBe(0);
    });

    it('refuses a file that grew past 20 MB after the URL was signed, and deletes it', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      storage.put(key, Buffer.concat([minimalPdf(), Buffer.alloc(IMPORT_MAX_BYTES)]), PDF);

      const res = await create(who, { key, name }).expect(400);

      expect(res.body.error.code).toBe('IMPORT_FILE_INVALID');
      expect(storage.versionCount(key)).toBe(0);
    });

    it('refuses a key that was never uploaded', async () => {
      const who = await signedIn();
      const res = await uploadUrl(who).expect(200);

      const created = await create(who, { key: res.body.key, name: 'Biology midterm.pdf' }).expect(
        400,
      );

      expect(created.body.error.code).toBe('IMPORT_FILE_INVALID');
    });

    it('refuses another teacher’s key and leaves their file alone', async () => {
      const owner = await signedIn();
      const other = await signedIn();
      const { key, name } = await upload(owner, Buffer.from('not a pdf'));

      const res = await create(other, { key, name }).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(storage.versionCount(key)).toBe(1);
    });

    it('refuses another teacher’s exam', async () => {
      const owner = await signedIn();
      const other = await signedIn();
      const { key, name } = await upload(other, minimalPdf());

      await create(other, { examId: owner.exam.id, key, name }).expect(404);
      expect(await db.prisma.importJob.count({ where: { examId: owner.exam.id } })).toBe(0);
    });

    it('refuses the same key twice', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      await create(who, { key, name }).expect(201);

      const res = await create(who, { key, name }).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await db.prisma.importJob.count({ where: { fileKey: key } })).toBe(1);
      // The first job's file stays.
      expect(storage.versionCount(key)).toBe(1);
      expect(await storedBytes(who.teacher.id)).toBe(minimalPdf().length);
    });

    it('refuses a file that would pass the storage limit, and deletes it', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      // Another upload used the space in between.
      await db.prisma.usageCounter.create({
        data: {
          userId: who.teacher.id,
          period: '2026-01',
          storageBytes: BigInt(PLANS.free.storageBytes),
        },
      });

      const res = await create(who, { key, name }).expect(403);

      expect(res.body.error.code).toBe('LIMIT_REACHED');
      expect(storage.versionCount(key)).toBe(0);
      expect(await db.prisma.importJob.count({ where: { ownerId: who.teacher.id } })).toBe(0);
    });

    it('refuses an upload older than 30 minutes and deletes it', async () => {
      const who = await signedIn();
      const key = `imports/${who.teacher.id}/${uuidv7(Date.now() - 31 * 60 * 1000)}/original.pdf`;
      storage.put(key, minimalPdf(), PDF);

      const res = await create(who, { key, name: 'Biology midterm.pdf' }).expect(400);

      expect(res.body.error.code).toBe('IMPORT_FILE_INVALID');
      expect(storage.versionCount(key)).toBe(0);
      expect(await db.prisma.importJob.count({ where: { ownerId: who.teacher.id } })).toBe(0);
    });

    it('deletes the checked file when the job can’t be saved', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      jest
        .spyOn(t.app.get(LimitsService), 'consume')
        .mockRejectedValueOnce(new Error('connection lost'));

      await create(who, { key, name }).expect(500);

      expect(storage.versionCount(key)).toBe(0);
      expect(await db.prisma.importJob.count({ where: { ownerId: who.teacher.id } })).toBe(0);
      jest.restoreAllMocks();
    });

    it('refuses a malformed key', async () => {
      const who = await signedIn();

      const res = await create(who, { key: 'imports/../../etc/passwd', name: 'a.pdf' }).expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /:id', () => {
    it('returns the teacher’s own job', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      const created = await create(who, { key, name }).expect(201);

      const res = await who.api().get(`/api/imports/${created.body.id}`).expect(200);

      expect(res.body).toEqual(created.body);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('answers 404 for another teacher’s job', async () => {
      const owner = await signedIn();
      const other = await signedIn();
      const { key, name } = await upload(owner, minimalPdf());
      const created = await create(owner, { key, name }).expect(201);

      const res = await other.api().get(`/api/imports/${created.body.id}`).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain(key);
      await other.api().get(`/api/imports/${UNKNOWN_ID}`).expect(404);
      await other.api().get('/api/imports/not-a-uuid').expect(400);
    });
  });

  describe('GET /:id view', () => {
    it('counts the drafts and those that need attention', async () => {
      const who = await signedIn();
      const { key, name } = await upload(who, minimalPdf());
      const created = await create(who, { key, name }).expect(201);
      expect(created.body).toMatchObject({
        pageCount: null,
        scanned: false,
        draftCount: 0,
        needsAttention: 0,
        canRetry: false,
      });
      await db.prisma.importJob.update({
        where: { id: created.body.id },
        data: { status: 'review', progress: 100, pageCount: 3, scannedPages: [2] },
      });
      await addDrafts(created.body.id, [[], ['ocr', 'low_confidence'], ['no_answer']]);

      const res = await who.api().get(`/api/imports/${created.body.id}`).expect(200);

      expect(importJobViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        status: 'review',
        pageCount: 3,
        scanned: true,
        draftCount: 3,
        needsAttention: 2,
        canRetry: false,
      });
    });
  });

  describe('POST /:id/retry', () => {
    /** A job of `who` that failed after writing a draft. */
    const failedJob = async (who: Teacher) => {
      const { key, name } = await upload(who, minimalPdf());
      const created = await create(who, { key, name }).expect(201);
      const id = created.body.id as string;
      await db.prisma.importJob.update({
        where: { id },
        data: {
          status: 'failed',
          error: 'IMPORT_FAILED',
          stage: 'ocr',
          progress: 40,
          attempts: 2,
          pageCount: 2,
          scannedPages: [2],
          startedAt: new Date(),
          finishedAt: new Date(),
        },
      });
      await addDrafts(id, [[]]);
      return { id, key };
    };

    it('queues a failed job again once, and wakes the runner', async () => {
      const who = await signedIn();
      const { id, key } = await failedJob(who);
      const wakes = queue.wakes;

      const res = await who.api().post(`/api/imports/${id}/retry`).expect(200);

      expect(importJobViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        id,
        status: 'queued',
        stage: null,
        progress: 0,
        errorCode: null,
        draftCount: 0,
        needsAttention: 0,
        canRetry: false,
      });
      const job = await db.prisma.importJob.findUniqueOrThrow({ where: { id } });
      expect(job).toMatchObject({
        status: 'queued',
        attempts: 0,
        error: null,
        startedAt: null,
        finishedAt: null,
      });
      expect(job.retriedAt).toBeInstanceOf(Date);
      expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(0);
      expect(queue.wakes).toBe(wakes + 1);
      // The same upload is used again.
      expect(storage.versionCount(key)).toBe(1);
    });

    it('refuses a second retry with 409', async () => {
      const who = await signedIn();
      const { id } = await failedJob(who);
      await who.api().post(`/api/imports/${id}/retry`).expect(200);
      // It failed again.
      await db.prisma.importJob.update({
        where: { id },
        data: { status: 'failed', error: 'IMPORT_FAILED' },
      });
      const view = await who.api().get(`/api/imports/${id}`).expect(200);
      expect(view.body.canRetry).toBe(false);

      const res = await who.api().post(`/api/imports/${id}/retry`).expect(409);

      expect(res.body.error).toMatchObject({
        code: 'IMPORT_NOT_RETRYABLE',
        message: 'This import can’t be retried. Upload the file again.',
      });
      expect((await db.prisma.importJob.findUniqueOrThrow({ where: { id } })).status).toBe(
        'failed',
      );
    });

    it.each(['queued', 'processing', 'review'] as const)(
      'refuses a %s job with 409',
      async (status) => {
        const who = await signedIn();
        const { id } = await failedJob(who);
        await db.prisma.importJob.update({ where: { id }, data: { status, error: null } });

        const res = await who.api().post(`/api/imports/${id}/retry`).expect(409);

        expect(res.body.error.code).toBe('IMPORT_NOT_RETRYABLE');
        expect((await db.prisma.importJob.findUniqueOrThrow({ where: { id } })).status).toBe(
          status,
        );
      },
    );

    it('answers 404 for another teacher’s job and leaves it alone', async () => {
      const owner = await signedIn();
      const other = await signedIn();
      const { id } = await failedJob(owner);

      const res = await other.api().post(`/api/imports/${id}/retry`).expect(404);

      expect(res.body.error.code).toBe('NOT_FOUND');
      const job = await db.prisma.importJob.findUniqueOrThrow({ where: { id } });
      expect(job).toMatchObject({ status: 'failed', retriedAt: null });
      expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(1);
      await other.api().post(`/api/imports/${UNKNOWN_ID}/retry`).expect(404);
      await other.api().post('/api/imports/not-a-uuid/retry').expect(400);
    });

    it('needs a signed-in teacher', async () => {
      await t.http().post(`/api/imports/${UNKNOWN_ID}/retry`).expect(401);
    });

    it('shares the imports rate limit', async () => {
      const who = await signedIn();
      const { id } = await failedJob(who);
      // failedJob made 1 of the 10 imports; a refused create still counts.
      for (let i = 0; i < 9; i++)
        await create(who, { key: FOREIGN_KEY, name: 'a.pdf' }).expect(404);

      const res = await who.api().post(`/api/imports/${id}/retry`).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
    });
  });

  it('limits each teacher to 10 imports an hour', async () => {
    const who = await signedIn();
    for (let i = 0; i < 10; i++) {
      await create(who, { key: FOREIGN_KEY, name: 'a.pdf' }).expect(404);
    }

    const res = await create(who, { key: FOREIGN_KEY, name: 'a.pdf' }).expect(429);

    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBeDefined();
    // Upload URLs have their own bucket, so the teacher can still pick a file.
    await uploadUrl(who).expect(200);
    // Another teacher is not affected.
    const other = await signedIn();
    await create(other, { key: FOREIGN_KEY, name: 'a.pdf' }).expect(404);
  });

  it('limits each teacher to 30 upload URLs an hour, apart from imports', async () => {
    const who = await signedIn();
    for (let i = 0; i < 30; i++) await uploadUrl(who).expect(200);

    const res = await uploadUrl(who).expect(429);

    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBeDefined();
    // Asking for upload URLs used none of the 10 imports.
    await create(who, { key: FOREIGN_KEY, name: 'a.pdf' }).expect(404);
    await uploadUrl(await signedIn()).expect(200);
  });

  it('deletes an exam’s import files, every version, and frees their storage with the exam', async () => {
    const who = await signedIn();
    const content = minimalPdf();
    const { key, name } = await upload(who, content);
    const job = (await create(who, { key, name }).expect(201)).body.id as string;
    storage.put(key, content, PDF);
    const page = `imports/${who.teacher.id}/${job}/pages/1.png`;
    storage.put(page, 'png');
    // The same teacher's other exam keeps its import.
    const otherExam = await createExam(db.prisma, who.teacher.id);
    const kept = await upload(who, content);
    await create(who, { examId: otherExam.id, ...kept }).expect(201);
    expect(await storedBytes(who.teacher.id)).toBe(2 * content.length);

    await who.api().delete(`/api/exams/${who.exam.id}`).expect(204);
    await t.app.get(StorageCleanup).idle();

    expect(storage.keys(`imports/${who.teacher.id}/${job}/`)).toEqual([]);
    expect(storage.versionCount(kept.key)).toBe(1);
    expect(await storedBytes(who.teacher.id)).toBe(content.length);
  });

  it('deletes every version of the teacher’s files when they delete their account', async () => {
    const who = await signedIn();
    const other = await signedIn();
    const { key, name } = await upload(who, minimalPdf());
    await create(who, { key, name }).expect(201);
    const stray = (await upload(who, minimalPdf())).key;
    storage.hide(stray);
    const avatar = `avatars/${who.teacher.id}/${UNKNOWN_ID}.webp`;
    storage.put(avatar, 'image');
    const kept = (await upload(other, minimalPdf())).key;

    await who.api().delete('/api/users/me').send({ confirmEmail: who.teacher.email }).expect(204);
    await t.app.get(StorageCleanup).idle();

    expect(storage.keys(`imports/${who.teacher.id}/`)).toEqual([]);
    expect(storage.keys(`avatars/${who.teacher.id}/`)).toEqual([]);
    expect(storage.versionCount(kept)).toBe(1);
  });
});
