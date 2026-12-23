import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type ImportDraft,
  type ImportProgress,
  importJobViewSchema,
  PLANS,
  type ServerEventPayloads,
} from '@gradify/shared';
import { ImportProcessError, type ImportDoneLine } from '../../src/lib/importProcess';
import { STORAGE_TOKEN } from '../../src/lib/storage/storage.service';
import { usagePeriod } from '../../src/modules/limits/limits.service';
import { TokensService } from '../../src/modules/auth/tokens';
import {
  IMPORT_PROCESS,
  type ImportRun,
  JOB_RUNNER_OPTIONS,
  type JobRunnerOptions,
  JobRunner,
} from '../../src/modules/jobs/jobRunner';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createExam, createTeacher } from '../support/factories';
import { FakeStorage } from '../support/fakeStorage';
import { closeSockets, connectSocket, listenTestApp, record, waitFor } from '../support/socket';
import { minimalPdf } from '../support/zip';

const PDF = 'application/pdf';
const MINUTE = 60_000;
/** The hash POST /api/imports stores for minimalPdf(): the runner checks the file still has it. */
const PDF_HASH = createHash('sha256').update(minimalPdf()).digest('hex');

const draft = (position: number, flags: ImportDraft['flags'] = []): ImportDraft => ({
  position,
  page: 1,
  bbox: [56, 100 + position, 539, 140 + position],
  rawText: `${position}. What is ${position} + 1?\nA. ${position}\nB. ${position + 1}`,
  proposedType: 'mcq',
  stem: `What is ${position} + 1?`,
  options: [
    { id: 'o1', text: String(position) },
    { id: 'o2', text: String(position + 1) },
  ],
  proposedCorrect: flags.includes('no_answer') ? null : { optionId: 'o2' },
  confidence: flags.length > 0 ? 0.7 : 1,
  flags,
});

const doneLine = (change: Partial<ImportDoneLine> = {}): ImportDoneLine => ({
  stage: 'done',
  pageCount: 1,
  scannedPages: [],
  ocrPages: [],
  skippedPages: [],
  drafts: [draft(1)],
  ...change,
});

/** Stands in for the python worker. Each test sets `behaviour`. */
class FakeWorker {
  readonly calls: ImportRun[] = [];
  /** The input file's bytes as the worker saw them. */
  readonly inputs: Buffer[] = [];
  running = 0;
  maxRunning = 0;
  /** Releases a test's gate, so a failed test can't leave a run waiting forever. */
  private readonly gates: (() => void)[] = [];
  behaviour: (run: ImportRun) => Promise<ImportDoneLine> = async () => doneLine();

  readonly run = async (run: ImportRun): Promise<ImportDoneLine> => {
    this.calls.push(run);
    this.inputs.push(await readFile(run.inputPath));
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
    try {
      return await this.behaviour(run);
    } finally {
      this.running--;
    }
  };

  /** A promise the behaviour can wait on; released by the test or by releaseGates(). */
  gate(): { wait: Promise<void>; release: () => void } {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => (release = resolve));
    this.gates.push(release);
    return { wait, release };
  }

  releaseGates(): void {
    for (const release of this.gates.splice(0)) release();
  }

  reset(): void {
    this.calls.length = 0;
    this.inputs.length = 0;
    this.maxRunning = 0;
    this.behaviour = async () => doneLine();
  }
}

/** Waits for the signal, then fails like the real process does when it is killed. */
const untilAborted = (run: ImportRun) =>
  new Promise<never>((_resolve, reject) => {
    run.signal.addEventListener('abort', () => reject(new ImportProcessError('aborted')), {
      once: true,
    });
  });

async function eventually(check: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('Timed out');
    await sleep(25);
  }
}

describe('JobRunner', () => {
  let db: TestDatabase;
  let t: TestApp;
  let url: string;
  let runner: JobRunner;
  let tokens: TokensService;
  const storage = new FakeStorage();
  const worker = new FakeWorker();

  beforeAll(async () => {
    db = await createTestDatabase();
    t = await createTestApp(db, {
      overrides: [
        { provide: STORAGE_TOKEN, useValue: storage },
        { provide: IMPORT_PROCESS, useValue: worker.run },
        {
          provide: JOB_RUNNER_OPTIONS,
          useValue: { progressIntervalMs: 200 } satisfies JobRunnerOptions,
        },
      ],
    });
    url = await listenTestApp(t);
    runner = t.app.get(JobRunner);
    tokens = t.app.get(TokensService);
    await runner.whenIdle();
  });
  afterEach(async () => {
    closeSockets();
    jest.restoreAllMocks();
    worker.releaseGates();
    await runner.whenIdle();
    worker.reset();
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
    return { teacher, exam, token, api };
  };
  type Teacher = Awaited<ReturnType<typeof signedIn>>;

  /** Uploads a PDF and creates the job through the API, which wakes the runner. */
  const importThroughApi = async (who: Teacher) => {
    const content = minimalPdf();
    const res = await who
      .api()
      .post('/api/imports/upload-url')
      .send({ examId: who.exam.id, fileName: 'Paper.pdf', contentType: PDF, size: content.length })
      .expect(200);
    const key = res.body.key as string;
    storage.put(key, content, PDF);
    const created = await who
      .api()
      .post('/api/imports')
      .send({ examId: who.exam.id, key, name: 'Paper.pdf' })
      .expect(201);
    return { id: created.body.id as string, key, content };
  };

  /** A queued job written straight to the database, without waking the runner. */
  const queuedJob = async (who: Teacher, data: Record<string, unknown> = {}) => {
    const id = crypto.randomUUID();
    const key = `imports/${who.teacher.id}/${id}/original.pdf`;
    storage.put(key, minimalPdf(), PDF);
    await db.prisma.importJob.create({
      data: {
        id,
        ownerId: who.teacher.id,
        examId: who.exam.id,
        fileKey: key,
        fileName: 'Paper.pdf',
        fileHash: PDF_HASH,
        fileSize: minimalPdf().length,
        mime: PDF,
        status: 'queued',
        ...data,
      },
    });
    return { id, key };
  };

  const job = (id: string) => db.prisma.importJob.findUniqueOrThrow({ where: { id } });

  it('takes a job from queued through processing to review, live on the teacher’s socket', async () => {
    const who = await signedIn();
    await db.prisma.usageCounter.create({
      data: { userId: who.teacher.id, period: usagePeriod(), ocrPages: 45 },
    });
    const socket = await connectSocket(url, who.token);
    const progress = record(socket, 'import:progress');
    const gate = worker.gate();
    worker.behaviour = async (run) => {
      // Sent at once: the same stage within 200 ms is held back, a new stage always goes.
      run.onProgress({ stage: 'reading', progress: 5, page: 1, pageCount: 4 });
      run.onProgress({ stage: 'reading', progress: 6, page: 2, pageCount: 4 });
      run.onProgress({ stage: 'reading', progress: 7, page: 3, pageCount: 4 });
      run.onProgress({ stage: 'ocr', progress: 10, page: 2, pageCount: 4 });
      run.onProgress({ stage: 'ocr', progress: 30, page: 3, pageCount: 4 });
      run.onProgress({ stage: 'finding_questions', progress: 70 });
      run.onProgress({ stage: 'matching_key', progress: 90 });
      await gate.wait;
      return doneLine({
        pageCount: 4,
        scannedPages: [2, 3, 4],
        ocrPages: [2, 3],
        skippedPages: [4],
        drafts: [draft(1), draft(2, ['no_answer']), draft(3)],
      });
    };
    const done = waitFor(socket, 'import:done', () => true, 20_000);

    const { id, content } = await importThroughApi(who);
    // The lines may arrive before the POST answers, so look at what was recorded.
    await eventually(async () => progress.some((event) => event.stage === 'matching_key'));

    // While it runs, a reload sees where it is.
    const midway = await who.api().get(`/api/imports/${id}`).expect(200);
    expect(midway.body).toMatchObject({
      status: 'processing',
      stage: 'matching_key',
      progress: 90,
      pageCount: 4,
      scanned: true,
      draftCount: 0,
      canRetry: false,
    });
    expect((await job(id)).attempts).toBe(1);
    expect(worker.calls[0]?.maxOcrPages).toBe(PLANS.free.ocrPagesPerMonth - 45);
    expect(worker.inputs[0]).toEqual(content);
    gate.release();

    const payload: ServerEventPayloads['import:done'] = await done;
    expect(payload).toEqual({
      jobId: id,
      examId: who.exam.id,
      status: 'review',
      draftCount: 3,
      needsAttention: 1,
    });
    expect(progress.map(({ stage, progress: value }) => [stage, value])).toEqual([
      ['reading', 5],
      ['ocr', 10],
      ['finding_questions', 70],
      ['matching_key', 90],
    ]);
    expect(progress[0]).toEqual<ImportProgress>({
      jobId: id,
      examId: who.exam.id,
      stage: 'reading',
      progress: 5,
      page: 1,
      pageCount: 4,
    });

    const finished = await job(id);
    expect(finished).toMatchObject({
      status: 'review',
      progress: 100,
      pageCount: 4,
      ocrPages: 2,
      scannedPages: [2, 3, 4],
      skippedPages: [4],
      error: null,
    });
    expect(finished.finishedAt).toBeInstanceOf(Date);
    const drafts = await db.prisma.importDraft.findMany({
      where: { jobId: id },
      orderBy: { position: 'asc' },
    });
    expect(drafts).toHaveLength(3);
    expect(drafts[1]).toMatchObject({
      position: 2,
      page: 1,
      bbox: [56, 102, 539, 142],
      rawText: draft(2).rawText,
      proposedType: 'mcq',
      stem: 'What is 2 + 1?',
      options: draft(2).options,
      proposedCorrect: null,
      confidence: 0.7,
      flags: ['no_answer'],
      status: 'pending',
    });
    expect(drafts[0]?.proposedCorrect).toEqual({ optionId: 'o2' });
    // The OCR'd pages count toward the month.
    const usage = await db.prisma.usageCounter.findUniqueOrThrow({
      where: { userId_period: { userId: who.teacher.id, period: usagePeriod() } },
    });
    expect(usage.ocrPages).toBe(47);

    const view = await who.api().get(`/api/imports/${id}`).expect(200);
    expect(importJobViewSchema.parse(view.body)).toEqual(view.body);
    expect(view.body).toMatchObject({
      status: 'review',
      progress: 100,
      pageCount: 4,
      scanned: true,
      draftCount: 3,
      needsAttention: 1,
      errorCode: null,
      canRetry: false,
    });
  });

  it('stores a DOCX draft without a bbox as null', async () => {
    const who = await signedIn();
    worker.behaviour = async () =>
      doneLine({
        drafts: [
          {
            ...draft(1),
            bbox: null,
            proposedType: 'true_false',
            options: [true, false],
            proposedCorrect: { value: true },
          },
        ],
      });

    const { id } = await queuedJob(who);
    runner.wake();
    await runner.whenIdle();

    const [stored] = await db.prisma.importDraft.findMany({ where: { jobId: id } });
    expect(stored).toMatchObject({
      bbox: null,
      proposedType: 'true_false',
      options: [true, false],
      proposedCorrect: { value: true },
    });
  });

  it('fails a crashed job with IMPORT_FAILED and keeps the upload', async () => {
    const who = await signedIn();
    const socket = await connectSocket(url, who.token);
    const remove = jest.spyOn(storage, 'deleteAllVersions');
    const removePrefix = jest.spyOn(storage, 'deletePrefixAllVersions');
    worker.behaviour = async (run) => {
      run.onProgress({ stage: 'reading', progress: 5 });
      throw new ImportProcessError('crash', 'Traceback: boom');
    };
    const done = waitFor(socket, 'import:done');

    const { id, key } = await importThroughApi(who);

    expect(await done).toEqual({
      jobId: id,
      examId: who.exam.id,
      status: 'failed',
      error: 'IMPORT_FAILED',
    });
    const failed = await job(id);
    expect(failed).toMatchObject({ status: 'failed', error: 'IMPORT_FAILED', attempts: 1 });
    expect(failed.finishedAt).toBeInstanceOf(Date);
    expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(0);
    expect(storage.versionCount(key)).toBe(1);
    expect(remove).not.toHaveBeenCalled();
    expect(removePrefix).not.toHaveBeenCalled();
    const view = await who.api().get(`/api/imports/${id}`).expect(200);
    expect(view.body).toMatchObject({
      status: 'failed',
      errorCode: 'IMPORT_FAILED',
      canRetry: true,
    });
  });

  it.each([
    ['empty', 'IMPORT_FILE_INVALID'],
    ['too_large', 'IMPORT_FILE_INVALID'],
    ['unreadable', 'IMPORT_FAILED'],
    ['timeout', 'IMPORT_FAILED'],
    ['invalid_output', 'IMPORT_FAILED'],
    ['output_too_large', 'IMPORT_FAILED'],
  ] as const)('turns a worker %s into %s', async (code, errorCode) => {
    const who = await signedIn();
    worker.behaviour = async () => {
      throw new ImportProcessError(code);
    };

    const { id } = await queuedJob(who);
    runner.wake();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({ status: 'failed', error: errorCode });
  });

  const partialLine = (drafts: ImportDraft[]) => ({
    stage: 'partial' as const,
    drafts,
    pageSizes: [
      [612, 792],
      [595.28, 841.89],
    ] as [number, number][],
  });

  it('keeps the drafts found before a crash, with the page sizes, and says so', async () => {
    const who = await signedIn();
    const socket = await connectSocket(url, who.token);
    worker.behaviour = async (run) => {
      run.onPartial(partialLine([draft(1)]));
      run.onPartial(partialLine([draft(1), draft(2, ['no_answer'])]));
      throw new ImportProcessError('crash', 'Traceback: boom');
    };
    const done = waitFor(socket, 'import:done');

    const { id } = await importThroughApi(who);

    expect(await done).toEqual({
      jobId: id,
      examId: who.exam.id,
      status: 'failed',
      error: 'IMPORT_FAILED',
      draftCount: 2,
      needsAttention: 1,
    });
    await runner.whenIdle();
    const failed = await job(id);
    expect(failed).toMatchObject({
      status: 'failed',
      pageCount: 2,
      pageSizes: [
        [612, 792],
        [595.28, 841.89],
      ],
    });
    expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(2);
    const view = await who.api().get(`/api/imports/${id}`).expect(200);
    expect(view.body).toMatchObject({ draftCount: 2, canReview: true, canRetry: true });
  });

  it.each(['timeout', 'output_too_large', 'invalid_output'] as const)(
    'keeps the partial drafts when the run ends in %s',
    async (code) => {
      const who = await signedIn();
      worker.behaviour = async (run) => {
        run.onPartial(partialLine([draft(1), draft(2)]));
        throw new ImportProcessError(code);
      };

      const { id } = await queuedJob(who);
      runner.wake();
      await runner.whenIdle();

      expect(await job(id)).toMatchObject({ status: 'failed', error: 'IMPORT_FAILED' });
      expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(2);
    },
  );

  it('fails the job as an invalid file when the upload changed after it was checked', async () => {
    const who = await signedIn();
    const { id, key } = await queuedJob(who);
    // A second PUT to the same presigned URL, after POST /api/imports checked the first.
    storage.put(key, Buffer.concat([minimalPdf(), Buffer.from('% swapped')]), PDF);

    runner.wake();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({ status: 'failed', error: 'IMPORT_FILE_INVALID' });
    expect(worker.calls).toHaveLength(0);
  });

  it('counts the pages OCR read before a run failed against the monthly limit', async () => {
    const who = await signedIn();
    worker.behaviour = async (run) => {
      run.onProgress({ stage: 'ocr', progress: 10, page: 1, pageCount: 3 });
      run.onProgress({ stage: 'ocr', progress: 23, page: 2, pageCount: 3 });
      run.onPartial(partialLine([draft(1)]));
      throw new ImportProcessError('timeout');
    };

    const { id } = await queuedJob(who);
    runner.wake();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({ status: 'failed', ocrPages: 2 });
    const counter = await db.prisma.usageCounter.findUniqueOrThrow({
      where: { userId_period: { userId: who.teacher.id, period: usagePeriod() } },
    });
    expect(counter.ocrPages).toBe(2);
  });

  it('stores the page sizes of the done line', async () => {
    const who = await signedIn();
    worker.behaviour = async () =>
      doneLine({
        pageCount: 2,
        pageSizes: [
          [612, 792],
          [612, 792],
        ],
      });

    const { id } = await queuedJob(who);
    runner.wake();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({
      status: 'review',
      pageSizes: [
        [612, 792],
        [612, 792],
      ],
    });
  });

  it('keeps approved and edited drafts across a retry, without making them twice', async () => {
    const who = await signedIn();
    const { id } = await queuedJob(who, { status: 'failed', error: 'IMPORT_FAILED' });
    const row = (position: number, data: Record<string, unknown>) => ({
      jobId: id,
      position,
      page: 1,
      rawText: '',
      proposedType: 'mcq' as const,
      stem: `What is ${position} + 1?`,
      options: [
        { id: 'o1', text: 'a' },
        { id: 'o2', text: 'b' },
      ],
      proposedCorrect: { optionId: 'o2' },
      confidence: 1,
      ...data,
    });
    await db.prisma.importDraft.createMany({
      data: [
        row(1, { status: 'approved', stem: '  what IS 1 +  1? ' }),
        row(2, { edited: true, stem: 'My own wording' }),
        row(3, {}),
      ],
    });
    worker.behaviour = async () => doneLine({ drafts: [draft(1), draft(2), draft(3)] });

    await who.api().post(`/api/imports/${id}/retry`).expect(200);
    await runner.whenIdle();

    const drafts = await db.prisma.importDraft.findMany({
      where: { jobId: id },
      orderBy: [{ page: 'asc' }, { position: 'asc' }],
    });
    expect(drafts.map((d) => [d.position, d.stem, d.status])).toEqual([
      // The worker's "What is 1 + 1?" is this one, only spaced and cased differently: skipped.
      [1, '  what IS 1 +  1? ', 'approved'],
      [2, 'My own wording', 'pending'],
      [4, 'What is 2 + 1?', 'pending'],
      [5, 'What is 3 + 1?', 'pending'],
    ]);
    expect((await job(id)).status).toBe('review');
  });

  it('doesn’t bring back drafts the teacher removed when the job is retried', async () => {
    const who = await signedIn();
    const { id } = await queuedJob(who, { status: 'failed', error: 'IMPORT_FAILED' });
    await db.prisma.importDraft.create({
      data: {
        jobId: id,
        position: 1,
        page: 1,
        rawText: '',
        proposedType: 'mcq',
        stem: 'What is 1 + 1?',
        options: [
          { id: 'o1', text: '1' },
          { id: 'o2', text: '2' },
        ],
        proposedCorrect: { optionId: 'o2' },
        confidence: 1,
        status: 'removed',
      },
    });
    worker.behaviour = async () => doneLine({ drafts: [draft(1), draft(2)] });

    await who.api().post(`/api/imports/${id}/retry`).expect(200);
    await runner.whenIdle();

    const drafts = await db.prisma.importDraft.findMany({
      where: { jobId: id },
      orderBy: [{ page: 'asc' }, { position: 'asc' }],
    });
    expect(drafts.map((d) => [d.stem, d.status])).toEqual([
      ['What is 1 + 1?', 'removed'],
      ['What is 2 + 1?', 'pending'],
    ]);
  });

  describe('the import-finished email', () => {
    const examTitle = async (who: Teacher) =>
      (await db.prisma.exam.findUniqueOrThrow({ where: { id: who.exam.id } })).title;

    it('says the questions are ready when the teacher has it on', async () => {
      const who = await signedIn();
      worker.behaviour = async () => doneLine({ drafts: [draft(1)] });

      const { id } = await importThroughApi(who);
      await runner.whenIdle();

      const email = await t.emails.waitFor(who.teacher.email);
      expect(email.subject).toBe('Your questions are ready to review');
      expect(email.text).toContain(
        `We found 1 question in Paper.pdf for ${await examTitle(who)}. Review them before they go into your exam.`,
      );
      expect(email.text).toContain(`http://localhost:3000/exams/${who.exam.id}/import/${id}`);
    });

    it('says the import didn’t finish, with the drafts kept', async () => {
      const who = await signedIn();
      worker.behaviour = async (run) => {
        run.onPartial(partialLine([draft(1), draft(2)]));
        throw new ImportProcessError('crash');
      };

      await importThroughApi(who);
      await runner.whenIdle();

      const email = await t.emails.waitFor(who.teacher.email);
      expect(email.subject).toBe('Your import didn’t finish');
      expect(email.text).toContain(
        `We couldn’t finish reading Paper.pdf for ${await examTitle(who)}.`,
      );
      expect(email.text).toContain('We kept the 2 questions found before it stopped.');
    });

    it('sends nothing when the teacher turned it off', async () => {
      const who = await signedIn();
      await db.prisma.user.update({
        where: { id: who.teacher.id },
        data: { notifyImportFinished: false },
      });

      await importThroughApi(who);
      await runner.whenIdle();
      worker.behaviour = async () => {
        throw new ImportProcessError('crash');
      };
      await queuedJob(who);
      runner.wake();
      await runner.whenIdle();

      expect(t.emails.to(who.teacher.email)).toEqual([]);
    });
  });

  it('fails the job with IMPORT_FAILED when its file can’t be downloaded', async () => {
    const who = await signedIn();
    const { id, key } = await queuedJob(who);
    await storage.deleteAllVersions(key);

    runner.wake();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({ status: 'failed', error: 'IMPORT_FAILED' });
    expect(worker.calls).toHaveLength(0);
  });

  it('runs one job at a time', async () => {
    const who = await signedIn();
    worker.behaviour = async () => {
      await sleep(100);
      return doneLine();
    };
    const first = await queuedJob(who);
    const second = await queuedJob(who);

    runner.wake();
    runner.wake();
    await runner.whenIdle();

    expect(worker.calls).toHaveLength(2);
    expect(worker.maxRunning).toBe(1);
    expect((await job(first.id)).status).toBe('review');
    expect((await job(second.id)).status).toBe('review');
  });

  it('gives two claims at the same moment different jobs', async () => {
    const who = await signedIn();
    const first = await queuedJob(who);
    const second = await queuedJob(who);

    const claimed = await Promise.all([runner.claimNext(), runner.claimNext()]);

    expect(claimed.map((row) => row?.id).sort()).toEqual([first.id, second.id].sort());
    for (const { id } of [first, second]) {
      expect(await job(id)).toMatchObject({ status: 'processing', attempts: 1 });
    }
    expect(await runner.claimNext()).toBeNull();
    // Out of the way of the other tests.
    await db.prisma.importJob.updateMany({
      where: { id: { in: [first.id, second.id] } },
      data: { status: 'failed', error: 'IMPORT_FAILED' },
    });
  });

  it('claims once per wake when the queue is empty, and never polls', async () => {
    const claim = jest.spyOn(runner, 'claimNext');

    runner.wake();
    await runner.whenIdle();
    expect(claim).toHaveBeenCalledTimes(1);

    await sleep(500);
    expect(claim).toHaveBeenCalledTimes(1);

    runner.wake();
    await runner.whenIdle();
    expect(claim).toHaveBeenCalledTimes(2);
  });
});

/** The host stops the API with SIGTERM and starts a new one: app.close() runs the same hooks. */
describe('JobRunner across restarts', () => {
  let db: TestDatabase;
  let apps: TestApp[] = [];
  const storage = new FakeStorage();
  const worker = new FakeWorker();

  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    for (const app of apps) await app.close();
    apps = [];
    worker.reset();
  });
  afterAll(() => db.close());

  const boot = async (options: JobRunnerOptions = {}) => {
    const t = await createTestApp(db, {
      overrides: [
        { provide: STORAGE_TOKEN, useValue: storage },
        { provide: IMPORT_PROCESS, useValue: worker.run },
        { provide: JOB_RUNNER_OPTIONS, useValue: options },
      ],
    });
    apps.push(t);
    return { t, runner: t.app.get(JobRunner) };
  };
  const shutDown = async (t: TestApp) => {
    apps = apps.filter((app) => app !== t);
    await t.close();
  };

  const owner = async () => {
    const teacher = await createTeacher(db.prisma, { emailVerifiedAt: new Date() });
    const exam = await createExam(db.prisma, teacher.id);
    return { teacher, exam };
  };

  const insertJob = async (data: Record<string, unknown>) => {
    const { teacher, exam } = await owner();
    const id = crypto.randomUUID();
    const key = `imports/${teacher.id}/${id}/original.pdf`;
    storage.put(key, minimalPdf(), PDF);
    await db.prisma.importJob.create({
      data: {
        id,
        ownerId: teacher.id,
        examId: exam.id,
        fileKey: key,
        fileName: 'Paper.pdf',
        fileHash: PDF_HASH,
        fileSize: minimalPdf().length,
        mime: PDF,
        status: 'queued',
        ...data,
      },
    });
    return id;
  };
  const job = (id: string) => db.prisma.importJob.findUniqueOrThrow({ where: { id } });

  it('requeues a job left processing for over 10 minutes and runs it at boot', async () => {
    const id = await insertJob({
      status: 'processing',
      attempts: 1,
      stage: 'ocr',
      progress: 40,
      startedAt: new Date(Date.now() - 11 * MINUTE),
    });

    const { runner } = await boot();
    await runner.whenIdle();

    expect(await job(id)).toMatchObject({ status: 'review', attempts: 2, progress: 100 });
    expect(worker.calls).toHaveLength(1);
  });

  it('fails a stuck job that was already requeued once', async () => {
    const id = await insertJob({
      status: 'processing',
      attempts: 2,
      startedAt: new Date(Date.now() - 11 * MINUTE),
    });

    const { runner } = await boot();
    await runner.whenIdle();

    const failed = await job(id);
    expect(failed).toMatchObject({ status: 'failed', error: 'IMPORT_FAILED', attempts: 2 });
    expect(failed.finishedAt).toBeInstanceOf(Date);
    expect(worker.calls).toHaveLength(0);
  });

  it('emails the teacher when boot recovery fails a stuck job', async () => {
    const id = await insertJob({
      status: 'processing',
      attempts: 2,
      startedAt: new Date(Date.now() - 11 * MINUTE),
    });
    const { ownerId } = await job(id);
    const { email } = await db.prisma.user.findUniqueOrThrow({ where: { id: ownerId } });

    const { t, runner } = await boot();
    await runner.whenIdle();

    const sent = await t.emails.waitFor(email);
    expect(sent.subject).toBe('Your import didn’t finish');
    expect(sent.text).not.toContain('We kept');
  });

  it('runs the queued jobs it finds at boot', async () => {
    const id = await insertJob({});

    const { runner } = await boot();
    await runner.whenIdle();

    expect((await job(id)).status).toBe('review');
  });

  it('leaves a younger processing job alone, then requeues it once it is stuck', async () => {
    const id = await insertJob({ status: 'processing', attempts: 1, startedAt: new Date() });

    // Long enough that booting, even on a busy machine, ends before the job is stuck.
    const { runner } = await boot({ stuckAfterMs: 8_000 });
    await runner.whenIdle();
    expect((await job(id)).status).toBe('processing');
    expect(worker.calls).toHaveLength(0);

    await eventually(async () => (await job(id)).status === 'review', 20_000);
    expect((await job(id)).attempts).toBe(2);
  });

  it('puts the running job back in the queue on shutdown, without using up an attempt', async () => {
    worker.behaviour = untilAborted;
    const id = await insertJob({});
    const first = await boot();
    await eventually(async () => worker.calls.length === 1);
    expect(await job(id)).toMatchObject({ status: 'processing', attempts: 1 });

    await shutDown(first.t);

    const requeued = await job(id);
    expect(requeued).toMatchObject({ status: 'queued', attempts: 0, stage: null, progress: 0 });
    expect(requeued.startedAt).toBeNull();

    // The next instance finishes it.
    worker.behaviour = async () => doneLine();
    const second = await boot();
    await second.runner.whenIdle();
    expect(await job(id)).toMatchObject({ status: 'review', attempts: 1 });
  });

  describe('when the final write meets a busy database', () => {
    const busy = () =>
      new Error('Transaction API error: Unable to start a transaction in the given time.');
    const crash = async () => {
      throw new ImportProcessError('crash', 'No module named gradify_import');
    };
    /** Boots, then makes the next `times` transactions fail as a full pool does. */
    const bootBusy = async (times: number, options: JobRunnerOptions = {}) => {
      const booted = await boot({ writeRetryDelaysMs: [10, 20, 40], ...options });
      await booted.runner.whenIdle();
      const transaction = jest.spyOn(booted.t.app.get(PrismaService), 'transaction');
      for (let i = 0; i < times; i++) transaction.mockRejectedValueOnce(busy());
      return { ...booted, transaction };
    };

    it('tries marking a crashed job failed again, and the job ends failed', async () => {
      worker.behaviour = crash;
      const { runner, transaction } = await bootBusy(1);

      const id = await insertJob({});
      runner.wake();
      await runner.whenIdle();

      expect(await job(id)).toMatchObject({ status: 'failed', error: 'IMPORT_FAILED' });
      expect(transaction).toHaveBeenCalledTimes(2);
    });

    it('tries storing a finished job again, and the job ends in review', async () => {
      worker.behaviour = async () => doneLine();
      const { runner, transaction } = await bootBusy(2);

      const id = await insertJob({});
      runner.wake();
      await runner.whenIdle();

      expect(await job(id)).toMatchObject({ status: 'review', progress: 100 });
      expect(await db.prisma.importDraft.count({ where: { jobId: id } })).toBe(1);
      expect(transaction).toHaveBeenCalledTimes(3);
    });

    it('hands a job it could not mark failed to the stuck check, without a restart', async () => {
      let runs = 0;
      worker.behaviour = async () => {
        runs += 1;
        return runs === 1 ? crash() : doneLine();
      };
      // 1 try + 3 retries, all refused.
      const { runner } = await bootBusy(4, { stuckAfterMs: 3_000 });

      const id = await insertJob({});
      runner.wake();
      await runner.whenIdle();
      expect((await job(id)).status).toBe('processing');

      await eventually(async () => (await job(id)).status === 'review', 15_000);
      expect((await job(id)).attempts).toBe(2);
    });
  });
});
