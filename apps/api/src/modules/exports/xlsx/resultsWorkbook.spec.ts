import { PassThrough } from 'node:stream';
import type { SessionResults } from '@gradify/shared';
import ExcelJS from 'exceljs';
import type { ResultsExport } from '../../results/results.service';
import { writeResultsWorkbook } from './resultsWorkbook';

const results: SessionResults = {
  session: {
    id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    examTitle: '=Data Structures — Quiz 3',
    mode: 'live',
    state: 'ended',
    versionNo: 2,
    endedAt: '2026-12-20T10:30:00.000Z',
  },
  summary: {
    submitted: 2,
    participants: 4,
    averagePercent: 71,
    medianPercent: 71,
    highestPercent: 80,
    averageDurationSec: 789,
  },
  distribution: [0, 0, 0, 0, 0, 0, 1, 0, 1, 0],
  questions: [
    {
      questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
      position: 1,
      title: 'What is the time complexity of binary search?',
      type: 'mcq',
      percentCorrect: 84,
      discrimination: -0.42,
      averageTimeSec: 31,
      commonWrongAnswer: '-O(n)',
    },
    {
      questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d',
      position: 2,
      title: 'A tree has no cycles.',
      type: 'true_false',
      percentCorrect: null,
      discrimination: null,
      averageTimeSec: null,
      commonWrongAnswer: null,
    },
  ],
  computedAt: '2026-12-20T10:31:00.000Z',
};

const data: ResultsExport = {
  results,
  startedAt: new Date('2026-12-20T10:00:00Z'),
  maxScore: 15,
  students: [
    {
      name: '=HYPERLINK("http://x","y")',
      status: 'submitted',
      score: 12,
      percent: 80,
      rank: 1,
      startedAt: new Date('2026-12-20T10:00:40Z'),
      submittedAt: new Date('2026-12-20T10:13:49Z'),
      durationSec: 789,
      submitReason: 'student',
    },
    {
      name: 'Awa Ndiaye',
      status: 'submitted',
      score: 9.5,
      percent: 63,
      rank: 2,
      startedAt: new Date('2026-12-20T10:00:40Z'),
      submittedAt: new Date('2026-12-20T10:15:00Z'),
      durationSec: 860,
      submitReason: 'time_up',
    },
    {
      name: '@home',
      status: 'in_progress',
      score: null,
      percent: null,
      rank: null,
      startedAt: new Date('2026-12-20T10:01:00Z'),
      submittedAt: null,
      durationSec: null,
      submitReason: null,
    },
    {
      name: 'Bakary Jallow',
      status: 'not_started',
      score: null,
      percent: null,
      rank: null,
      startedAt: null,
      submittedAt: null,
      durationSec: null,
      submitReason: null,
    },
  ],
};

const NOW = new Date('2026-12-21T09:00:00Z');
/**
 * A duration is a fraction of a day; ExcelJS reads a cell in a time format back as a Date from
 * Excel's day zero (1899-12-30), so 789 s comes back as 00:13:09 on that day.
 */
const duration = (seconds: number) => new Date(Date.UTC(1899, 11, 30) + seconds * 1000);

async function render(input: ResultsExport, tz: string) {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise((resolve) => stream.on('end', resolve));
  await writeResultsWorkbook(input, stream, { tz, now: NOW });
  await ended;
  const buffer = Buffer.concat(chunks);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  return { workbook, buffer };
}

const rowValues = (sheet: ExcelJS.Worksheet, row: number) =>
  (sheet.getRow(row).values as unknown[]).slice(1);

/** Every text cell, on every sheet. */
function allText(workbook: ExcelJS.Workbook): string[] {
  const texts: string[] = [];
  workbook.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        if (typeof cell.value === 'string') texts.push(cell.value);
      }),
    ),
  );
  return texts;
}

describe('writeResultsWorkbook', () => {
  it('writes a zip that loads back, with the three sheets in order', async () => {
    const { workbook, buffer } = await render(data, 'UTC');

    expect(buffer.subarray(0, 2).toString()).toBe('PK');
    expect(workbook.worksheets.map(({ name }) => name)).toEqual([
      'Students',
      'Questions',
      'Summary',
    ]);
  });

  describe('Students', () => {
    it('has a bold, frozen header and one row per student, in the given order', async () => {
      const { workbook } = await render(data, 'UTC');
      const sheet = workbook.getWorksheet('Students')!;

      expect(rowValues(sheet, 1)).toEqual([
        'Name',
        'Score (out of 15)',
        'Percent',
        'Started',
        'Submitted',
        'Time taken',
        'How it ended',
      ]);
      expect(sheet.getRow(1).getCell(1).font?.bold).toBe(true);
      expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      expect(sheet.rowCount).toBe(1 + data.students.length);
      expect(sheet.getColumn(1).width).toBeGreaterThan(10);
    });

    it('has no monitoring column', async () => {
      const { workbook } = await render(data, 'UTC');
      const header = rowValues(workbook.getWorksheet('Students')!, 1).join(' ');

      expect(header).not.toMatch(/flag|monitor|event/i);
    });

    it('writes numbers, percents, dates and durations as typed cells', async () => {
      const { workbook } = await render(data, 'UTC');
      const row = workbook.getWorksheet('Students')!.getRow(2);

      expect(row.getCell(2).value).toBe(12);
      expect(row.getCell(2).numFmt).toBe('0.##');
      expect(row.getCell(3).value).toBe(0.8);
      expect(row.getCell(3).numFmt).toBe('0%');
      expect(row.getCell(4).value).toEqual(new Date('2026-12-20T10:00:40Z'));
      expect(row.getCell(4).numFmt).toBe('yyyy-mm-dd hh:mm');
      expect(row.getCell(5).value).toEqual(new Date('2026-12-20T10:13:49Z'));
      expect(row.getCell(6).value).toEqual(duration(789));
      expect(row.getCell(6).numFmt).toBe('[h]:mm:ss');
      expect(row.getCell(7).value).toBe('Submitted');
      expect(workbook.getWorksheet('Students')!.getRow(3).getCell(7).value).toBe(
        'Time ran out (auto-submitted)',
      );
    });

    it('shows the times in the teacher’s zone', async () => {
      const { workbook } = await render(data, 'America/New_York');
      const row = workbook.getWorksheet('Students')!.getRow(2);

      expect(row.getCell(4).value).toEqual(new Date('2026-12-20T05:00:40Z'));
      expect(row.getCell(5).value).toEqual(new Date('2026-12-20T05:13:49Z'));
    });

    it('leaves score and percent blank and names the status until a student submits', async () => {
      const { workbook } = await render(data, 'UTC');
      const sheet = workbook.getWorksheet('Students')!;

      const working = sheet.getRow(4);
      expect(working.getCell(2).value).toBeNull();
      expect(working.getCell(3).value).toBeNull();
      expect(working.getCell(4).value).toEqual(new Date('2026-12-20T10:01:00Z'));
      expect(working.getCell(5).value).toBeNull();
      expect(working.getCell(6).value).toBeNull();
      expect(working.getCell(7).value).toBe('In progress');
      expect(sheet.getRow(5).getCell(7).value).toBe('Not started');
    });

    it('escapes names that would run as formulas', async () => {
      const { workbook } = await render(data, 'UTC');
      const sheet = workbook.getWorksheet('Students')!;

      expect(sheet.getRow(2).getCell(1).value).toBe('\'=HYPERLINK("http://x","y")');
      expect(sheet.getRow(2).getCell(1).type).toBe(ExcelJS.ValueType.String);
      expect(sheet.getRow(4).getCell(1).value).toBe("'@home");
      expect(sheet.getRow(3).getCell(1).value).toBe('Awa Ndiaye');
    });
  });

  describe('Questions', () => {
    it('lists the questions with their aggregates', async () => {
      const { workbook } = await render(data, 'UTC');
      const sheet = workbook.getWorksheet('Questions')!;

      expect(rowValues(sheet, 1)).toEqual([
        'Number',
        'Type',
        '% correct',
        'Discrimination',
        'Most common wrong answer',
      ]);
      expect(sheet.getRow(1).getCell(1).font?.bold).toBe(true);
      expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      expect(sheet.rowCount).toBe(3);

      const first = sheet.getRow(2);
      expect(first.getCell(1).value).toBe(1);
      expect(first.getCell(2).value).toBe('Multiple choice');
      expect(first.getCell(3).value).toBe(0.84);
      expect(first.getCell(3).numFmt).toBe('0%');
      // Negative stays a number, not escaped text.
      expect(first.getCell(4).value).toBe(-0.42);
      expect(first.getCell(4).type).toBe(ExcelJS.ValueType.Number);
      expect(first.getCell(4).numFmt).toBe('0.00');
      expect(first.getCell(5).value).toBe("'-O(n)");

      const second = sheet.getRow(3);
      expect(second.getCell(2).value).toBe('True / False');
      expect(second.getCell(3).value).toBeNull();
      expect(second.getCell(4).value).toBeNull();
      expect(second.getCell(5).value).toBeNull();
    });
  });

  describe('Summary', () => {
    it('names the session, the totals, the zone used and when it was made', async () => {
      const { workbook } = await render(data, 'Africa/Banjul');
      const sheet = workbook.getWorksheet('Summary')!;
      const rows = new Map<string, unknown>();
      sheet.eachRow((row) => rows.set(String(row.getCell(1).value), row.getCell(2).value));

      expect(rowValues(sheet, 1)).toEqual(['Item', 'Value']);
      expect(rows.get('Exam')).toBe("'=Data Structures — Quiz 3");
      expect(rows.get('Mode')).toBe('Live classroom');
      expect(rows.get('Version')).toBe(2);
      expect(rows.get('State')).toBe('Ended');
      expect(rows.get('Started')).toEqual(new Date('2026-12-20T10:00:00Z'));
      expect(rows.get('Ended')).toEqual(new Date('2026-12-20T10:30:00Z'));
      expect(rows.get('Time zone')).toBe('Africa/Banjul');
      expect(rows.get('Students')).toBe(4);
      expect(rows.get('Submitted')).toBe(2);
      expect(rows.get('Average')).toBe(0.71);
      expect(rows.get('Median')).toBe(0.71);
      expect(rows.get('Highest')).toBe(0.8);
      expect(rows.get('Average time')).toEqual(duration(789));
      expect(rows.get('Generated')).toEqual(NOW);
    });

    it('leaves what isn’t known yet blank', async () => {
      const { workbook } = await render(
        {
          ...data,
          startedAt: null,
          results: {
            ...results,
            session: { ...results.session, state: 'lobby', endedAt: null },
            summary: {
              submitted: 0,
              participants: 0,
              averagePercent: null,
              medianPercent: null,
              highestPercent: null,
              averageDurationSec: null,
            },
          },
          students: [],
        },
        'UTC',
      );
      const sheet = workbook.getWorksheet('Summary')!;
      const rows = new Map<string, unknown>();
      sheet.eachRow((row) => rows.set(String(row.getCell(1).value), row.getCell(2).value));

      expect(rows.get('Started')).toBeNull();
      expect(rows.get('Ended')).toBeNull();
      expect(rows.get('Average')).toBeNull();
      expect(rows.get('Average time')).toBeNull();
      expect(workbook.getWorksheet('Students')!.rowCount).toBe(1);
    });
  });

  it('never writes a string that starts like a formula, on any sheet', async () => {
    const { workbook } = await render(data, 'UTC');

    const texts = allText(workbook);
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.filter((text) => /^[=+\-@\t\r]/.test(text))).toEqual([]);
    // No cell holds a formula either.
    workbook.eachSheet((sheet) =>
      sheet.eachRow((row) =>
        row.eachCell((cell) => expect(cell.type).not.toBe(ExcelJS.ValueType.Formula)),
      ),
    );
  });
});
