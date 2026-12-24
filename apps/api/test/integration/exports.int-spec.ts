import { EXPORT_RATE_LIMIT } from '@gradify/shared';
import ExcelJS from 'exceljs';
import type { Response } from 'supertest';
import { DEMO_EMAIL, seedDemo } from '../../prisma/seed/demo';
import { STUDENTS } from '../../prisma/seed/students';
import { TokensService } from '../../src/modules/auth/tokens';
import { createTestApp, type TestApp } from '../support/app';
import { createTestDatabase, type TestDatabase } from '../support/database';
import { createAttempt, createExamSession } from '../support/factories';
import { pdfText } from '../support/pdfText';

const NOW = new Date('2026-12-10T08:00:00Z');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';
/** Typed by one student only: it must never reach an export. */
const SENTINEL = 'okapi-sentinel-typed-by-one-student';

/** Collects a binary body, which supertest would otherwise drop. */
function binary(res: unknown, done: (error: Error | null, body: Buffer) => void) {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
}

async function workbookOf(res: Response): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(res.body as ArrayBuffer);
  return workbook;
}

/** Every cell of every sheet, as text. */
function cellsOf(workbook: ExcelJS.Workbook): string[] {
  const cells: string[] = [];
  workbook.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        cells.push(cell.value instanceof Date ? cell.value.toISOString() : String(cell.value));
      }),
    ),
  );
  return cells;
}

describe('result exports', () => {
  let db: TestDatabase;
  let t: TestApp;
  let tokens: TokensService;

  beforeAll(async () => {
    db = await createTestDatabase();
    await seedDemo(db.prisma, NOW);
    t = await createTestApp(db);
    tokens = t.app.get(TokensService);
  });
  afterAll(async () => {
    await t.close();
    await db.close();
  });

  const download =
    (format: 'xlsx' | 'pdf') =>
    (sessionId: string, token?: string, query = '') => {
      const req = t
        .http()
        .get(`/api/sessions/${sessionId}/export.${format}${query}`)
        .buffer(true)
        .parse(binary);
      return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
    };
  const demo = async () => {
    const teacher = await db.prisma.user.findUniqueOrThrow({ where: { email: DEMO_EMAIL } });
    const session = await db.prisma.examSession.findFirstOrThrow({
      where: { joinCode: '482913', ownerId: teacher.id },
    });
    return { teacher, token: tokens.signAccess(teacher), session };
  };

  /** A session of a fresh teacher whose only student typed SENTINEL and is named a formula. */
  const sessionWithSentinel = async () => {
    const exam = await createExamSession(db.prisma, {
      mode: 'live',
      state: 'ended',
      startedAt: new Date('2026-12-20T09:00:00Z'),
      endedAt: new Date('2026-12-20T09:30:00Z'),
    });
    const attempt = await createAttempt(db.prisma, exam.session, {
      status: 'submitted',
      startedAt: new Date('2026-12-20T09:00:30Z'),
      submittedAt: new Date('2026-12-20T09:10:30Z'),
      score: 2,
      maxScore: 5,
      durationSec: 600,
      submitReason: 'student',
    });
    await db.prisma.participant.update({
      where: { id: attempt.participantId },
      data: { name: '=HYPERLINK("http://x","y")', nameKey: '=hyperlink("http://x","y")' },
    });
    const blank = exam.snapshot.questions.find(({ type }) => type === 'fill_blank')!;
    await db.prisma.answer.create({
      data: {
        attemptId: attempt.id,
        questionId: blank.id,
        response: { text: SENTINEL },
        isCorrect: false,
        clientSeq: 1,
        timeSpentMs: 10_000,
      },
    });
    return { ...exam, token: tokens.signAccess(exam.teacher), attempt };
  };

  describe('GET /api/sessions/:id/export.xlsx', () => {
    const get = download('xlsx');

    it('streams the workbook of the seeded Quiz 3 to its owner', async () => {
      const { token, session } = await demo();

      const res = await get(session.id, token).expect(200);
      const workbook = await workbookOf(res);

      expect(res.headers['content-type']).toBe(XLSX);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="Data-Structures-Quiz-3-\d{4}-\d{2}-\d{2}-results\.xlsx"; filename\*=UTF-8''Data%20Structures%20%E2%80%94%20Quiz%203-\d{4}-\d{2}-\d{2}-results\.xlsx$/,
      );
      expect(workbook.worksheets.map(({ name }) => name)).toEqual([
        'Students',
        'Questions',
        'Summary',
      ]);
      const students = workbook.getWorksheet('Students')!;
      expect(students.rowCount).toBe(1 + STUDENTS.length);
      expect(STUDENTS).toHaveLength(38);
      expect(students.getRow(1).getCell(2).value).toBe('Score (out of 15)');
      // Ranked first: the top score is 100 %.
      expect(students.getRow(2).getCell(3).value).toBe(1);
      expect(workbook.getWorksheet('Questions')!.rowCount).toBe(1 + 15);
    });

    it('dates the file and writes the times in the teacher’s zone', async () => {
      const { token, session } = await sessionWithSentinel();

      const utc = await get(session.id, token).expect(200);
      const kolkata = await get(session.id, token, '?tz=Asia%2FKolkata').expect(200);

      expect(utc.headers['content-disposition']).toContain('-2026-12-20-results.xlsx"');
      const row = (await workbookOf(kolkata)).getWorksheet('Students')!.getRow(2);
      expect(row.getCell(4).value).toEqual(new Date('2026-12-20T14:30:30Z'));
      expect(row.getCell(5).value).toEqual(new Date('2026-12-20T14:40:30Z'));
      const summary = (await workbookOf(kolkata)).getWorksheet('Summary')!;
      const zone = summary
        .getRows(1, summary.rowCount)!
        .find((r) => r.getCell(1).value === 'Time zone');
      expect(zone?.getCell(2).value).toBe('Asia/Kolkata');
    });

    it('escapes a name that would run as a formula and never writes a student’s answer', async () => {
      const { token, session } = await sessionWithSentinel();

      const res = await get(session.id, token).expect(200);
      const workbook = await workbookOf(res);
      const cells = cellsOf(workbook);

      expect(workbook.getWorksheet('Students')!.getRow(2).getCell(1).value).toBe(
        '\'=HYPERLINK("http://x","y")',
      );
      expect(cells.length).toBeGreaterThan(20);
      expect(cells.filter((cell) => cell.includes(SENTINEL))).toEqual([]);
      expect((res.body as Buffer).includes(SENTINEL)).toBe(false);
    });

    it('audits the export, without names', async () => {
      const { token, session, teacher } = await sessionWithSentinel();

      await get(session.id, token).expect(200);

      const logs = await db.prisma.auditLog.findMany({
        where: { action: 'results.exported', targetId: session.id },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        actorType: 'teacher',
        actorId: teacher.id,
        targetType: 'session',
        metadata: { format: 'xlsx' },
      });
      expect(JSON.stringify(logs[0]?.metadata)).not.toContain('HYPERLINK');
    });

    it('hides another teacher’s session, unaudited', async () => {
      const { session } = await demo();
      const other = await sessionWithSentinel();

      const res = await get(session.id, other.token).expect(404);

      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(JSON.parse((res.body as Buffer).toString()).error.code).toBe('NOT_FOUND');
      expect(
        await db.prisma.auditLog.count({
          where: { action: 'results.exported', targetId: session.id, actorId: other.teacher.id },
        }),
      ).toBe(0);
    });

    it('needs a signed-in teacher', async () => {
      const { session } = await demo();

      await get(session.id).expect(401);
    });

    it('refuses a malformed id, a time zone it doesn’t know and unknown parameters', async () => {
      const { token, session } = await sessionWithSentinel();

      const bad = [
        await get('not-a-uuid', token).expect(400),
        await get(session.id, token, '?tz=Mars%2FBase').expect(400),
        await get(session.id, token, `?tz=${'a'.repeat(65)}`).expect(400),
        await get(session.id, token, '?format=csv').expect(400),
      ];

      for (const res of bad) {
        expect(JSON.parse((res.body as Buffer).toString()).error.code).toBe('VALIDATION_ERROR');
      }
    });

    it(`allows ${EXPORT_RATE_LIMIT.max} exports a minute per teacher, then 429 with Retry-After`, async () => {
      const { token, session } = await sessionWithSentinel();

      for (let i = 0; i < EXPORT_RATE_LIMIT.max; i++) await get(session.id, token).expect(200);
      const refused = await get(session.id, token).expect(429);

      expect(JSON.parse((refused.body as Buffer).toString()).error.code).toBe('RATE_LIMITED');
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      // Each request came from its own IP: the limit is the teacher's.
      expect(
        await db.prisma.auditLog.count({
          where: { action: 'results.exported', targetId: session.id },
        }),
      ).toBe(EXPORT_RATE_LIMIT.max);
    });
  });

  describe('GET /api/sessions/:id/export.pdf', () => {
    const get = download('pdf');

    it('streams the results report of the seeded Quiz 3 to its owner', async () => {
      const { token, session } = await demo();

      const res = await get(session.id, token).expect(200);
      const body = res.body as Buffer;
      const { text } = await pdfText(body);
      const flat = text.replace(/\s+/g, ' ');

      expect(res.headers['content-type']).toBe(PDF);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="Data-Structures-Quiz-3-\d{4}-\d{2}-\d{2}-results\.pdf"; filename\*=UTF-8''Data%20Structures%20%E2%80%94%20Quiz%203-\d{4}-\d{2}-\d{2}-results\.pdf$/,
      );
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      expect(flat).toContain('Data Structures — Quiz 3');
      expect(flat).toContain('Test App');
      expect(flat).toContain('Score distribution');
      expect(flat).toContain(`${STUDENTS[0]!.name}`);
      expect(flat).toContain(`${STUDENTS[STUDENTS.length - 1]!.name}`);
      expect(flat).toContain('38 / 38');
    });

    it('dates the file and the start time in the teacher’s zone', async () => {
      const { token, session } = await sessionWithSentinel();

      const utc = await get(session.id, token).expect(200);
      const kolkata = await get(session.id, token, '?tz=Asia%2FKolkata').expect(200);
      const late = await get(session.id, token, '?tz=Pacific%2FKiritimati').expect(200);

      expect(utc.headers['content-disposition']).toContain('-2026-12-20-results.pdf"');
      // 09:00 UTC on the 20th is already the 20th at 23:00 in Kiritimati (UTC+14).
      expect(late.headers['content-disposition']).toContain('-2026-12-20-results.pdf"');
      const { text } = await pdfText(kolkata.body as Buffer);
      expect(text.replace(/\s+/g, ' ')).toContain('Started 20 Dec 2026, 14:30 (Asia/Kolkata)');
    });

    it('never writes a student’s answer', async () => {
      const { token, session } = await sessionWithSentinel();

      const res = await get(session.id, token).expect(200);
      const { text } = await pdfText(res.body as Buffer);

      // The student is listed, by name, as plain text.
      expect(text).toContain('=HYPERLINK("http://x","y")');
      expect(text).not.toContain(SENTINEL);
      expect((res.body as Buffer).includes(SENTINEL)).toBe(false);
    });

    it('audits the export as a PDF, without names', async () => {
      const { token, session, teacher } = await sessionWithSentinel();

      await get(session.id, token).expect(200);

      const logs = await db.prisma.auditLog.findMany({
        where: { action: 'results.exported', targetId: session.id },
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        actorType: 'teacher',
        actorId: teacher.id,
        targetType: 'session',
        metadata: { format: 'pdf' },
      });
      expect(JSON.stringify(logs[0]?.metadata)).not.toContain('HYPERLINK');
    });

    it('hides another teacher’s session, unaudited', async () => {
      const { session } = await demo();
      const other = await sessionWithSentinel();

      const res = await get(session.id, other.token).expect(404);

      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(JSON.parse((res.body as Buffer).toString()).error.code).toBe('NOT_FOUND');
      expect(
        await db.prisma.auditLog.count({
          where: { action: 'results.exported', targetId: session.id, actorId: other.teacher.id },
        }),
      ).toBe(0);
    });

    it('needs a signed-in teacher', async () => {
      const { session } = await demo();

      await get(session.id).expect(401);
    });

    it('refuses a malformed id, a time zone it doesn’t know and unknown parameters', async () => {
      const { token, session } = await sessionWithSentinel();

      const bad = [
        await get('not-a-uuid', token).expect(400),
        await get(session.id, token, '?tz=Mars%2FBase').expect(400),
        await get(session.id, token, `?tz=${'a'.repeat(65)}`).expect(400),
        await get(session.id, token, '?key=1').expect(400),
      ];

      for (const res of bad) {
        expect(JSON.parse((res.body as Buffer).toString()).error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  it('counts the workbook and the PDF in one bucket of exports a minute', async () => {
    const { token, session } = await sessionWithSentinel();
    const half = EXPORT_RATE_LIMIT.max / 2;

    for (let i = 0; i < half; i++) await download('xlsx')(session.id, token).expect(200);
    for (let i = 0; i < half; i++) await download('pdf')(session.id, token).expect(200);
    const refused = await download('pdf')(session.id, token).expect(429);

    expect(JSON.parse((refused.body as Buffer).toString()).error.code).toBe('RATE_LIMITED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    const logs = await db.prisma.auditLog.findMany({
      where: { action: 'results.exported', targetId: session.id },
    });
    expect(logs.map(({ metadata }) => (metadata as { format: string }).format).sort()).toEqual([
      ...Array<string>(half).fill('pdf'),
      ...Array<string>(half).fill('xlsx'),
    ]);
  });
});
