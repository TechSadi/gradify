import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import {
  importAddToExamResultSchema,
  importApproveAllResultSchema,
  importDraftListSchema,
  importDraftViewSchema,
  importJobViewSchema,
  importPageUrlSchema,
  PLANS,
} from '@gradify/shared';
import type { Prisma } from '../../src/generated/prisma/client';
import { readHostEnv } from '../../src/config/env';
import { runRenderProcess } from '../../src/lib/importProcess';
import { importPageKey } from '../../src/lib/storage/keys';
import { STORAGE_TOKEN } from '../../src/lib/storage/storage.service';
import { TokensService } from '../../src/modules/auth/tokens';
import { PAGE_RENDERER, type PageRenderRun } from '../../src/modules/imports/pageRenderer';
import { JOB_QUEUE, type JobQueue } from '../../src/modules/jobs/jobQueue';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createTeacher } from '../support/factories';
import { FakeStorage } from '../support/fakeStorage';
import { minimalPdf } from '../support/zip';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const UNKNOWN_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const FAKE_WORKER = resolve(__dirname, '../fixtures/worker/fakeWorker.mjs');
/** The hash POST /api/imports stored: a page is rendered only from the file it checked. */
const PDF_HASH = createHash('sha256').update(minimalPdf()).digest('hex');

/** The real render runner around the fake worker; `mode` 'render' writes a PNG for pages 1-3. */
class FakeRenderer {
  readonly calls: PageRenderRun[] = [];
  mode = 'render';
  running = 0;
  maxRunning = 0;
  readonly render = async (run: PageRenderRun): Promise<void> => {
    this.calls.push(run);
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
    try {
      await this.spawn(run);
    } finally {
      this.running--;
    }
  };

  private async spawn(run: PageRenderRun): Promise<void> {
    await runRenderProcess({
      command: {
        file: process.execPath,
        args: [
          FAKE_WORKER,
          this.mode,
          '--in',
          run.inputPath,
          '--render-page',
          String(run.page),
          '--out',
          run.outPath,
        ],
        env: {
          ...(readHostEnv().PATH !== undefined && { PATH: readHostEnv().PATH ?? '' }),
          TMPDIR: run.tempDir,
        },
      },
      cwd: run.tempDir,
      timeoutMs: 10_000,
    });
  }
}

describe('Import review', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;
  const storage = new FakeStorage();
  const renderer = new FakeRenderer();
  const queue: JobQueue = { wake: () => undefined };

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [
        { provide: STORAGE_TOKEN, useValue: storage },
        { provide: JOB_QUEUE, useValue: queue },
        { provide: PAGE_RENDERER, useValue: renderer.render },
      ],
    });
    tokens = t.app.get(TokensService);
  });
  afterEach(() => {
    renderer.calls.length = 0;
    renderer.mode = 'render';
    renderer.maxRunning = 0;
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const signedIn = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id);
    const token = tokens.signAccess(teacher);
    const api = () => t.http().set('Authorization', `Bearer ${token}`);
    return { teacher, exam, api };
  };
  type Teacher = Awaited<ReturnType<typeof signedIn>>;

  type DraftData = Partial<Prisma.ImportDraftCreateManyInput>;

  const mcq = (position: number, change: DraftData = {}): DraftData => ({
    position,
    page: 1,
    bbox: [56, 100, 539, 140],
    rawText: `${position}. What is ${position} + 1?`,
    proposedType: 'mcq',
    stem: `What is ${position} + 1?`,
    options: [
      { id: 'o1', text: String(position) },
      { id: 'o2', text: String(position + 1) },
    ],
    proposedCorrect: { optionId: 'o2' },
    confidence: 0.95,
    flags: [],
    ...change,
  });
  const noAnswer = (position: number, change: DraftData = {}) =>
    mcq(position, {
      proposedCorrect: null as never,
      flags: ['no_answer'],
      confidence: 0.7,
      ...change,
    });

  /** A job of `who` in `status` with these drafts, written straight to the database. */
  const jobWith = async (
    who: Teacher,
    drafts: DraftData[],
    data: Partial<Prisma.ImportJobUncheckedCreateInput> = {},
  ) => {
    const id = crypto.randomUUID();
    const pdf = (data.mime ?? PDF) === PDF;
    const fileKey = `imports/${who.teacher.id}/${id}/original.${pdf ? 'pdf' : 'docx'}`;
    storage.put(fileKey, minimalPdf(), data.mime ?? PDF);
    await db.prisma.importJob.create({
      data: {
        id,
        ownerId: who.teacher.id,
        examId: who.exam.id,
        fileKey,
        fileName: 'Paper.pdf',
        fileHash: PDF_HASH,
        fileSize: minimalPdf().length,
        mime: PDF,
        status: 'review',
        progress: 100,
        pageCount: 3,
        pageSizes: [
          [612, 792],
          [612, 792],
          [612, 792],
        ],
        ...data,
      },
    });
    if (drafts.length > 0) {
      await db.prisma.importDraft.createMany({
        data: drafts.map((draft) => ({ ...draft, jobId: id }) as Prisma.ImportDraftCreateManyInput),
      });
    }
    const rows = await db.prisma.importDraft.findMany({
      where: { jobId: id },
      orderBy: [{ page: 'asc' }, { position: 'asc' }],
    });
    return { id, fileKey, draftIds: rows.map((row) => row.id) };
  };

  const draftRow = (id: string) => db.prisma.importDraft.findUniqueOrThrow({ where: { id } });

  describe('GET /:id', () => {
    it('adds the kind, page sizes, skipped pages, approved count and canReview', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(
        who,
        [
          mcq(1, { status: 'approved' }),
          noAnswer(2),
          mcq(3, { status: 'removed', flags: ['ocr'] }),
        ],
        { skippedPages: [3], scannedPages: [3] },
      );

      const res = await who.api().get(`/api/imports/${id}`).expect(200);

      expect(importJobViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        kind: 'pdf',
        pageSizes: [
          [612, 792],
          [612, 792],
          [612, 792],
        ],
        skippedPages: [3],
        // The removed draft counts nowhere.
        draftCount: 2,
        needsAttention: 1,
        approvedCount: 1,
        canReview: true,
      });
      expect(draftIds).toHaveLength(3);
    });

    it('can be reviewed when failed with drafts kept, not when failed without', async () => {
      const who = await signedIn();
      const kept = await jobWith(who, [noAnswer(1)], { status: 'failed', error: 'IMPORT_FAILED' });
      const empty = await jobWith(who, [], { status: 'failed', error: 'IMPORT_FAILED' });

      expect((await who.api().get(`/api/imports/${kept.id}`)).body.canReview).toBe(true);
      expect((await who.api().get(`/api/imports/${empty.id}`)).body.canReview).toBe(false);
    });

    it('describes a DOCX without page sizes', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, [], { mime: DOCX, pageCount: 1, pageSizes: [[612, 792]] });

      const res = await who.api().get(`/api/imports/${id}`).expect(200);

      expect(res.body).toMatchObject({ kind: 'docx', pageSizes: null });
    });
  });

  describe('GET /:id/drafts', () => {
    it('lists the drafts not removed in paper order, with the builder’s fields', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, [
        mcq(5, { page: 2 }),
        noAnswer(2),
        mcq(1, { status: 'removed' }),
        mcq(3, { status: 'approved' }),
      ]);

      const res = await who.api().get(`/api/imports/${id}/drafts`).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(importDraftListSchema.parse(res.body)).toEqual(res.body);
      expect(res.body.drafts.map((d: { position: number }) => d.position)).toEqual([2, 3, 5]);
      expect(res.body.drafts[0]).toMatchObject({
        type: 'mcq',
        stem: 'What is 2 + 1?',
        correct: null,
        points: 1,
        explanation: null,
        matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
        flags: ['no_answer'],
        status: 'pending',
        questionId: null,
      });
    });
  });

  describe('owner checks', () => {
    it('answers 404 on every route for another teacher’s import, changing nothing', async () => {
      const owner = await signedIn();
      const other = await signedIn();
      const { id, draftIds } = await jobWith(owner, [mcq(1)]);
      const draft = draftIds[0]!;

      const calls = [
        other.api().get(`/api/imports/${id}`),
        other.api().get(`/api/imports/${id}/drafts`),
        other.api().patch(`/api/imports/${id}/drafts/${draft}`).send({ stem: 'Hacked' }),
        other.api().post(`/api/imports/${id}/drafts/${draft}/approve`),
        other.api().delete(`/api/imports/${id}/drafts/${draft}`),
        other.api().post(`/api/imports/${id}/drafts/approve-all`),
        other.api().post(`/api/imports/${id}/add-to-exam`),
        other.api().get(`/api/imports/${id}/pages/1`),
      ];
      for (const call of calls) {
        const res = await call.expect(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }

      expect(await draftRow(draft)).toMatchObject({ stem: 'What is 1 + 1?', status: 'pending' });
      expect(await db.prisma.question.count({ where: { examId: owner.exam.id } })).toBe(0);
      expect(renderer.calls).toHaveLength(0);
    });

    it('answers 404 for a draft of another job and 400 for malformed ids', async () => {
      const who = await signedIn();
      const first = await jobWith(who, [mcq(1)]);
      const second = await jobWith(who, [mcq(1)]);

      await who
        .api()
        .patch(`/api/imports/${first.id}/drafts/${second.draftIds[0]}`)
        .send({ stem: 'x' })
        .expect(404);
      await who.api().post(`/api/imports/${first.id}/drafts/${UNKNOWN_ID}/approve`).expect(404);
      await who.api().patch(`/api/imports/${first.id}/drafts/nope`).send({ stem: 'x' }).expect(400);
      await who.api().get(`/api/imports/nope/drafts`).expect(400);
    });

    it('needs a signed-in teacher', async () => {
      await t.http().get(`/api/imports/${UNKNOWN_ID}/drafts`).expect(401);
      await t.http().post(`/api/imports/${UNKNOWN_ID}/add-to-exam`).expect(401);
      await t.http().get(`/api/imports/${UNKNOWN_ID}/pages/1`).expect(401);
    });
  });

  describe('PATCH /:id/drafts/:draftId', () => {
    it('saves the edit, marks the draft edited and puts it back to pending', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1, { status: 'approved' })]);

      const res = await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send({
          stem: '  What is 1 + 2? ',
          correct: { optionId: 'o1' },
          points: 3,
          explanation: '',
        })
        .expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(importDraftViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({
        stem: 'What is 1 + 2?',
        correct: { optionId: 'o1' },
        points: 3,
        explanation: null,
        status: 'pending',
      });
      expect(await draftRow(draftIds[0]!)).toMatchObject({
        edited: true,
        status: 'pending',
        points: 3,
        proposedCorrect: { optionId: 'o1' },
      });
    });

    it('starts a new type from its defaults unless they are sent', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1), mcq(2)]);

      const toTrueFalse = await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send({ type: 'true_false' })
        .expect(200);
      const toBlank = await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[1]}`)
        .send({ type: 'fill_blank', correct: { accepted: ['3'] } })
        .expect(200);

      expect(toTrueFalse.body).toMatchObject({
        type: 'true_false',
        options: [true, false],
        correct: null,
      });
      expect(toBlank.body).toMatchObject({
        type: 'fill_blank',
        options: [],
        correct: { accepted: ['3'] },
      });
    });

    it.each([
      ['an empty body', {}],
      ['an unknown field', { status: 'approved' }],
      ['points of 0', { points: 0 }],
      ['true/false options on an MCQ', { options: [true, false] }],
      ['a true/false answer on an MCQ', { correct: { value: true } }],
    ])('refuses %s with 400', async (_name, body) => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1)]);

      const res = await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send(body)
        .expect(400);

      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(await draftRow(draftIds[0]!)).toMatchObject({ edited: false, stem: 'What is 1 + 1?' });
    });

    it.each(['queued', 'processing', 'done'] as const)(
      'answers 409 IMPORT_NOT_IN_REVIEW while the job is %s',
      async (status) => {
        const who = await signedIn();
        const { id, draftIds } = await jobWith(who, [mcq(1)], { status });

        const res = await who
          .api()
          .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
          .send({ stem: 'x' })
          .expect(409);

        expect(res.body.error).toMatchObject({
          code: 'IMPORT_NOT_IN_REVIEW',
          message: 'This import can’t be changed now. Refresh to see where it is.',
        });
      },
    );

    it('edits the drafts a failed run kept', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [noAnswer(1)], {
        status: 'failed',
        error: 'IMPORT_FAILED',
      });

      await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send({ correct: { optionId: 'o1' } })
        .expect(200);
    });

    it('answers 409 for a removed draft', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1, { status: 'removed' }), mcq(2)]);

      await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send({ stem: 'x' })
        .expect(409);
    });
  });

  describe('approving and removing', () => {
    it('refuses to approve a draft without a correct answer, listing the issues', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [noAnswer(1, { stem: '' })]);

      const res = await who
        .api()
        .post(`/api/imports/${id}/drafts/${draftIds[0]}/approve`)
        .expect(422);

      expect(res.body.error).toEqual({
        code: 'IMPORT_DRAFT_INVALID',
        message: 'Fix this question before approving it.',
        details: { issues: ['Add the question text.', 'Choose the correct answer.'] },
      });
      expect((await draftRow(draftIds[0]!)).status).toBe('pending');
    });

    it('approves a valid draft', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1)]);

      const res = await who
        .api()
        .post(`/api/imports/${id}/drafts/${draftIds[0]}/approve`)
        .expect(200);

      expect(res.body).toMatchObject({ id: draftIds[0], status: 'approved' });
      expect((await who.api().get(`/api/imports/${id}`)).body.approvedCount).toBe(1);
    });

    it('removes a draft: 204, gone from the list and the counts', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1), noAnswer(2)]);

      await who.api().delete(`/api/imports/${id}/drafts/${draftIds[1]}`).expect(204);
      await who.api().delete(`/api/imports/${id}/drafts/${draftIds[1]}`).expect(204);

      expect((await draftRow(draftIds[1]!)).status).toBe('removed');
      const list = await who.api().get(`/api/imports/${id}/drafts`).expect(200);
      expect(list.body.drafts).toHaveLength(1);
      const view = await who.api().get(`/api/imports/${id}`).expect(200);
      expect(view.body).toMatchObject({ draftCount: 1, needsAttention: 0 });
      await who.api().post(`/api/imports/${id}/drafts/${draftIds[1]}/approve`).expect(409);
    });

    it('approves every valid pending draft at once and counts the rest', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, [
        mcq(1),
        noAnswer(2),
        mcq(3),
        noAnswer(4),
        mcq(5, { status: 'approved' }),
        mcq(6, { status: 'removed' }),
      ]);

      const res = await who.api().post(`/api/imports/${id}/drafts/approve-all`).expect(200);

      expect(importApproveAllResultSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({ approved: 2, needsFixing: 2 });
      expect(res.body.drafts.map((d: { status: string }) => d.status)).toEqual([
        'approved',
        'pending',
        'approved',
        'pending',
        'approved',
      ]);
    });
  });

  describe('POST /:id/add-to-exam', () => {
    it('turns the approved drafts into questions in paper order, in one go, and finishes the job', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [
        mcq(1, { page: 2, status: 'approved', confidence: 0.81 }),
        mcq(2, { status: 'approved', confidence: 0.92 }),
        noAnswer(3),
        mcq(4, { status: 'removed' }),
      ]);

      const res = await who.api().post(`/api/imports/${id}/add-to-exam`).expect(200);

      expect(importAddToExamResultSchema.parse(res.body)).toEqual({
        added: 2,
        examId: who.exam.id,
      });
      const questions = await db.prisma.question.findMany({
        where: { examId: who.exam.id },
        orderBy: { position: 'asc' },
      });
      // draftIds are in paper order: page 1 position 2, 3, 4, then page 2 position 1.
      expect(questions.map((q) => [q.stem, q.source, q.importConfidence, q.importDraftId])).toEqual(
        [
          ['What is 2 + 1?', 'import', 0.92, draftIds[0]],
          ['What is 1 + 1?', 'import', 0.81, draftIds[3]],
        ],
      );
      expect(questions[0]).toMatchObject({ type: 'mcq', correct: { optionId: 'o2' }, points: 1 });
      expect((await draftRow(draftIds[0]!)).questionId).toBe(questions[0]!.id);
      expect((await draftRow(draftIds[3]!)).questionId).toBe(questions[1]!.id);
      expect((await draftRow(draftIds[1]!)).questionId).toBeNull();
      expect((await db.prisma.importJob.findUniqueOrThrow({ where: { id } })).status).toBe('done');
      // The questions are visible in the builder, after any already there.
      const exam = await who.api().get(`/api/exams/${who.exam.id}`).expect(200);
      expect(JSON.stringify(exam.body)).toContain('What is 2 + 1?');
    });

    it('refuses every change after the job is done', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(who, [mcq(1, { status: 'approved' }), mcq(2)]);
      await who.api().post(`/api/imports/${id}/add-to-exam`).expect(200);

      await who.api().post(`/api/imports/${id}/add-to-exam`).expect(409);
      await who.api().post(`/api/imports/${id}/drafts/${draftIds[1]}/approve`).expect(409);
      await who
        .api()
        .patch(`/api/imports/${id}/drafts/${draftIds[0]}`)
        .send({ stem: 'x' })
        .expect(409);
      await who.api().delete(`/api/imports/${id}/drafts/${draftIds[0]}`).expect(409);
      await who.api().post(`/api/imports/${id}/drafts/approve-all`).expect(409);
      expect(await db.prisma.question.count({ where: { examId: who.exam.id } })).toBe(1);
      // Still readable.
      await who.api().get(`/api/imports/${id}/drafts`).expect(200);
    });

    it('answers 409 IMPORT_NOTHING_APPROVED when nothing is approved', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, [mcq(1)]);

      const res = await who.api().post(`/api/imports/${id}/add-to-exam`).expect(409);

      expect(res.body.error).toMatchObject({
        code: 'IMPORT_NOTHING_APPROVED',
        message: 'Approve at least one question first.',
      });
      expect((await db.prisma.importJob.findUniqueOrThrow({ where: { id } })).status).toBe(
        'review',
      );
    });

    it('adds nothing when the batch would pass the questions limit', async () => {
      const who = await signedIn();
      const max = PLANS.free.questionsPerExam;
      await db.prisma.question.createMany({
        data: Array.from({ length: max - 1 }, (_, index) => ({
          examId: who.exam.id,
          position: index + 1,
          type: 'true_false' as const,
          stem: `Q${index + 1}`,
          options: [true, false],
          correct: { value: true },
        })),
      });
      const { id, draftIds } = await jobWith(who, [
        mcq(1, { status: 'approved' }),
        mcq(2, { status: 'approved' }),
      ]);

      const res = await who.api().post(`/api/imports/${id}/add-to-exam`).expect(403);

      expect(res.body.error).toMatchObject({
        code: 'LIMIT_REACHED',
        details: { limit: 'questionsPerExam' },
      });
      expect(await db.prisma.question.count({ where: { examId: who.exam.id } })).toBe(max - 1);
      expect((await draftRow(draftIds[0]!)).questionId).toBeNull();
      expect((await db.prisma.importJob.findUniqueOrThrow({ where: { id } })).status).toBe(
        'review',
      );
    });

    it('adds the approved drafts a failed run kept', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, [mcq(1, { status: 'approved' })], {
        status: 'failed',
        error: 'IMPORT_FAILED',
      });

      await who.api().post(`/api/imports/${id}/add-to-exam`).expect(200);

      expect(await db.prisma.question.count({ where: { examId: who.exam.id } })).toBe(1);
    });
  });

  describe('GET /:id/pages/:n', () => {
    it('renders the page once, caches it in B2 and signs an inline URL for 10 minutes', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, []);
      const key = importPageKey(who.teacher.id, id, 2);

      const first = await who.api().get(`/api/imports/${id}/pages/2`).expect(200);
      const second = await who.api().get(`/api/imports/${id}/pages/2`).expect(200);

      expect(first.headers['cache-control']).toBe('no-store');
      expect(importPageUrlSchema.parse(first.body)).toEqual(first.body);
      const url = new URL(first.body.url as string);
      expect(url.pathname).toBe(`/uploads/${key}`);
      expect(url.searchParams.get('response-content-disposition')).toBe('inline');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
      const ttl = Date.parse(first.body.expiresAt as string) - Date.now();
      expect(ttl).toBeGreaterThan(590_000);
      expect(ttl).toBeLessThanOrEqual(600_000);
      expect(renderer.calls).toHaveLength(1);
      expect(renderer.calls[0]?.page).toBe(2);
      expect(second.body.url).toBe(first.body.url);
      expect(storage.uploads.filter((upload) => upload.key === key)).toEqual([
        { key, contentType: 'image/png' },
      ]);
      expect((await storage.head(key))?.contentType).toBe('image/png');
    });

    it('renders one page at a time', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, []);

      const responses = await Promise.all(
        [1, 2, 3].map((page) => who.api().get(`/api/imports/${id}/pages/${page}`)),
      );

      expect(responses.map((res) => res.status)).toEqual([200, 200, 200]);
      expect(renderer.calls).toHaveLength(3);
      expect(renderer.maxRunning).toBe(1);
      expect(new Set(renderer.calls.map((run) => run.tempDir)).size).toBe(3);
    });

    it.each([
      ['a page past the last', 4, {}],
      ['a page skipped over the scan limit', 3, { scannedPages: [3], skippedPages: [3] }],
      ['a DOCX', 1, { mime: DOCX, pageCount: 1, pageSizes: null as never }],
      ['a job not read yet', 1, { status: 'processing' as const, pageCount: null }],
    ])('answers 422 IMPORT_PAGE_UNAVAILABLE for %s', async (_name, page, data) => {
      const who = await signedIn();
      const { id } = await jobWith(who, [], data);

      const res = await who.api().get(`/api/imports/${id}/pages/${page}`).expect(422);

      expect(res.body.error).toMatchObject({
        code: 'IMPORT_PAGE_UNAVAILABLE',
        message: 'We couldn’t show this page.',
      });
      expect(renderer.calls).toHaveLength(0);
    });

    it.each(['0', '-1', 'abc', '1.5'])('answers 400 for page %s', async (page) => {
      const who = await signedIn();
      const { id } = await jobWith(who, []);

      await who.api().get(`/api/imports/${id}/pages/${page}`).expect(400);
    });

    it('answers 422 when the worker can’t render the page, storing nothing', async () => {
      const who = await signedIn();
      // The fake worker refuses pages past 3, like a PDF shorter than its page count claims.
      const { id } = await jobWith(who, [], { pageCount: 5 });

      const res = await who.api().get(`/api/imports/${id}/pages/5`).expect(422);

      expect(res.body.error.code).toBe('IMPORT_PAGE_UNAVAILABLE');
      expect(await storage.head(importPageKey(who.teacher.id, id, 5))).toBeNull();
      const log = t.logs().find((line) => line['msg'] === 'A page render failed');
      expect(log).toMatchObject({ jobId: id, page: 5, reason: 'unreadable' });
    });

    it('answers 422 without rendering when the upload changed after it was checked', async () => {
      const who = await signedIn();
      const { id, fileKey } = await jobWith(who, []);
      storage.put(fileKey, Buffer.concat([minimalPdf(), Buffer.from('% swapped')]), PDF);

      const res = await who.api().get(`/api/imports/${id}/pages/1`).expect(422);

      expect(res.body.error.code).toBe('IMPORT_PAGE_UNAVAILABLE');
      expect(renderer.calls).toHaveLength(0);
      expect(await storage.head(importPageKey(who.teacher.id, id, 1))).toBeNull();
    });

    it('answers 422 once the original was deleted, but still shows a page already stored', async () => {
      const who = await signedIn();
      const { id, fileKey } = await jobWith(who, []);
      await who.api().get(`/api/imports/${id}/pages/1`).expect(200);
      // The bucket's lifecycle rule removes originals 30 days after their upload.
      await storage.deleteAllVersions(fileKey);

      await who.api().get(`/api/imports/${id}/pages/1`).expect(200);
      const res = await who.api().get(`/api/imports/${id}/pages/2`).expect(422);

      expect(res.body.error).toMatchObject({
        code: 'IMPORT_PAGE_UNAVAILABLE',
        message: 'We couldn’t show this page.',
      });
      expect(renderer.calls).toHaveLength(1);
      const logged = t
        .logs()
        .filter((line) => line['msg'] === 'A page render failed' && line['jobId'] === id);
      expect(logged).toMatchObject([{ page: 2, reason: 'missing' }]);
    });

    it('still answers 500 when storage fails for another reason', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, []);
      const download = jest
        .spyOn(storage, 'download')
        .mockRejectedValueOnce(Object.assign(new Error('NoSuchBucket'), { name: 'NoSuchBucket' }));

      try {
        await who.api().get(`/api/imports/${id}/pages/1`).expect(500);
      } finally {
        download.mockRestore();
      }
    });

    it('limits each teacher to 120 page URLs an hour, cached or not', async () => {
      const who = await signedIn();
      const { id } = await jobWith(who, []);
      await who.api().get(`/api/imports/${id}/pages/1`).expect(200);
      for (let i = 1; i < 120; i++) await who.api().get(`/api/imports/${id}/pages/1`).expect(200);

      const res = await who.api().get(`/api/imports/${id}/pages/1`).expect(429);

      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(renderer.calls).toHaveLength(1);
      // Another teacher is not affected.
      const other = await signedIn();
      const theirs = await jobWith(other, []);
      await other.api().get(`/api/imports/${theirs.id}/pages/1`).expect(200);
    });
  });

  describe('POST /:id/retry', () => {
    it('keeps approved, edited and removed drafts and deletes the rest', async () => {
      const who = await signedIn();
      const { id, draftIds } = await jobWith(
        who,
        [
          mcq(1, { status: 'approved' }),
          mcq(2, { edited: true }),
          mcq(3),
          mcq(4, { status: 'removed' }),
        ],
        { status: 'failed', error: 'IMPORT_FAILED' },
      );

      await who.api().post(`/api/imports/${id}/retry`).expect(200);

      const left = await db.prisma.importDraft.findMany({
        where: { jobId: id },
        orderBy: { position: 'asc' },
      });
      // A removed draft stays (still removed), so the next run doesn't make it again.
      expect(left.map((d) => d.id)).toEqual([draftIds[0], draftIds[1], draftIds[3]]);
      const job = await db.prisma.importJob.findUniqueOrThrow({ where: { id } });
      expect(job).toMatchObject({ status: 'queued', pageSizes: null });
    });
  });
});
