import { PassThrough } from 'node:stream';
import type { SessionResults } from '@gradify/shared';
import { pdfText } from '../../../../test/support/pdfText';
import type { ExportStudent, ResultsExport } from '../../results/results.service';
import { buildResultsReport, writeResultsReport } from './resultsReport';

const results: SessionResults = {
  session: {
    id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
    examTitle: 'Data Structures — Quiz 3',
    mode: 'live',
    state: 'ended',
    versionNo: 2,
    endedAt: '2026-12-20T10:30:00.000Z',
  },
  summary: {
    submitted: 2,
    participants: 4,
    averagePercent: 71,
    medianPercent: 72,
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
      commonWrongAnswer: 'O(n log n)',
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
    {
      questionId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e',
      position: 3,
      title: 'Half of n, written as a fraction.',
      type: 'fill_blank',
      percentCorrect: 40,
      discrimination: 0.31,
      averageTimeSec: 75,
      commonWrongAnswer: '2/n',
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
      name: 'Fatou Ceesay',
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
      name: 'Lamin Touray',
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

const NOW = new Date('2026-12-21T09:05:00Z');
const OPTIONS = { tz: 'UTC', now: NOW, appName: 'Test App' };

async function render(input: ResultsExport, options = OPTIONS) {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise((resolve) => stream.on('end', resolve));
  await writeResultsReport(input, stream, options);
  await ended;
  const pdf = Buffer.concat(chunks);
  return { pdf, ...(await pdfText(pdf)) };
}

/** pdf.js may split or join runs with spaces and line breaks: compare on single spaces. */
const squash = (text: string) => text.replace(/\s+/g, ' ');
const occurrences = (text: string, needle: string) => text.split(needle).length - 1;

const emptySession: ResultsExport = {
  ...data,
  results: {
    ...results,
    session: { ...results.session, state: 'open', endedAt: null },
    summary: {
      submitted: 0,
      participants: 0,
      averagePercent: null,
      medianPercent: null,
      highestPercent: null,
      averageDurationSec: null,
    },
    distribution: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    questions: results.questions.map((question) => ({
      ...question,
      percentCorrect: null,
      discrimination: null,
      averageTimeSec: null,
      commonWrongAnswer: null,
    })),
  },
  students: [],
};

function student(index: number): ExportStudent {
  return {
    name: `Student ${String(index).padStart(3, '0')}`,
    status: 'submitted',
    score: index % 16,
    percent: Math.round(((index % 16) / 15) * 100),
    rank: index,
    startedAt: new Date('2026-12-20T10:00:40Z'),
    submittedAt: new Date('2026-12-20T10:20:40Z'),
    durationSec: 1200,
    submitReason: 'student',
  };
}

describe('writeResultsReport', () => {
  it('writes a PDF with the header, summary, distribution, questions and students', async () => {
    const { pdf, text, pages } = await render(data);
    const flat = squash(text);

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(flat).toContain(`Page ${pages} of ${pages}`);
    for (const expected of [
      'Test App',
      'Results report',
      'Data Structures — Quiz 3',
      'Live classroom',
      'Ended',
      'Version 2',
      'Started 20 Dec 2026, 10:00 (UTC)',
      'Generated 21 Dec 2026, 09:05',
      'RESULTS REPORT',
      // Summary, as the Results page writes it (labels in capitals).
      'SUBMITTED',
      '2 / 4',
      'AVERAGE',
      '71%',
      'MEDIAN',
      '72%',
      'HIGHEST',
      '80%',
      'AVERAGE TIME',
      '13:09',
      // Distribution: bins and counts.
      'Score distribution',
      '0–9',
      '60–69',
      '90–100',
      'Score (%) · number of students',
      // Questions.
      'Questions',
      'What is the time complexity of binary search?',
      'Multiple choice',
      'True / False',
      'Fill in the blank',
      '84%',
      '−0.42',
      '0.31',
      '0:31',
      '1:15',
      'O(n log n)',
      '"2/n"',
      // Students.
      'Students',
      'Fatou Ceesay',
      'Awa Ndiaye',
      'Lamin Touray',
      'Bakary Jallow',
      '12 / 15',
      '9.5 / 15',
      '14:20',
      'In progress',
      'Not started',
      'Time ran out (auto-submitted)',
      'Page 1 of',
    ]) {
      expect({ expected, found: flat.includes(expected) }).toEqual({ expected, found: true });
    }
  });

  it('writes the start and generation times in the teacher’s zone', async () => {
    const { text } = await render(data, { ...OPTIONS, tz: 'Asia/Kolkata' });
    const flat = squash(text);

    expect(flat).toContain('Started 20 Dec 2026, 15:30 (Asia/Kolkata)');
    expect(flat).toContain('Generated 21 Dec 2026, 14:35');
  });

  it('says there are no submissions yet instead of an empty chart', async () => {
    const { text } = await render(emptySession);
    const flat = squash(text);

    expect(flat).toContain('No submissions yet');
    expect(flat).toContain('No students yet');
    expect(flat).toContain('0 / 0');
    expect(flat).not.toContain('60–69');
    // The questions are still listed, with dashes.
    expect(flat).toContain('What is the time complexity of binary search?');
    expect(flat).toContain('Open');
  });

  it('wraps a very long title and name without failing', async () => {
    const title = `${'Very long exam title '.repeat(15)}end`;
    const name = `${'Longname'.repeat(37)}Z`;
    const input: ResultsExport = {
      ...data,
      results: { ...results, session: { ...results.session, examTitle: title } },
      students: [{ ...data.students[0]!, name }],
    };

    const { text } = await render(input);
    const flat = squash(text);

    expect(flat.replace(/ /g, '')).toContain(title.replace(/ /g, ''));
    expect(flat.replace(/ /g, '')).toContain(name);
  });

  it('runs onto more pages for a large class and repeats the table header', async () => {
    const input: ResultsExport = {
      ...data,
      students: Array.from({ length: 200 }, (_, i) => student(i + 1)),
    };

    const { text, pages } = await render(input);
    const flat = squash(text);

    expect(pages).toBeGreaterThan(2);
    expect(flat).toContain('Student 001');
    expect(flat).toContain('Student 200');
    expect(flat).toContain(`Page ${pages} of ${pages}`);
    // Only the students table header says it (in capitals), once on each page the table spans.
    expect(occurrences(flat, 'HOW IT ENDED')).toBeGreaterThanOrEqual(2);
    expect(occurrences(flat, 'HOW IT ENDED')).toBeLessThanOrEqual(pages);
  });

  it('keeps every text of a student as plain text', async () => {
    const input: ResultsExport = {
      ...data,
      students: [{ ...data.students[0]!, name: '<b>Bold</b> {"text":"x"} &amp;' }],
    };

    const { text } = await render(input);

    expect(squash(text)).toContain('<b>Bold</b> {"text":"x"} &amp;');
  });

  it('prints names and titles in extended Latin, Greek and Cyrillic', async () => {
    const input: ResultsExport = {
      ...data,
      results: {
        ...results,
        session: { ...results.session, examTitle: 'Контрольная работа 3' },
        questions: [{ ...results.questions[0]!, title: 'Τι είναι ένα δέντρο;' }],
      },
      students: [
        { ...data.students[0]!, name: 'Ɔmar Njie' },
        { ...data.students[1]!, name: 'Алексей Иванов' },
      ],
    };

    const { text } = await render(input);
    const flat = squash(text);

    for (const expected of [
      'Контрольная работа 3',
      'Τι είναι ένα δέντρο;',
      'Ɔmar Njie',
      'Алексей Иванов',
    ]) {
      expect({ expected, found: flat.includes(expected) }).toEqual({ expected, found: true });
    }
  });
});

describe('buildResultsReport', () => {
  it('names the document after the exam and uses only the bundled font', () => {
    const doc = buildResultsReport(data, OPTIONS);

    expect(doc.info?.title).toBe('Data Structures — Quiz 3 · Results report');
    expect(doc.info?.creator).toBe('Test App');
    expect(doc.pageSize).toBe('A4');
    expect(doc.pageOrientation).toBe('portrait');
    expect(doc.defaultStyle?.font).toBe('PlusJakartaSans');
    // Nothing is fetched or read from disk: no images.
    expect(doc.images).toBeUndefined();
  });

  it('numbers the students by their rank, as the Students tab, with a dash until submitted', () => {
    const tied: ResultsExport = {
      ...data,
      students: [
        { ...data.students[0]!, rank: 1 },
        { ...data.students[1]!, rank: 1 },
        ...data.students.slice(2),
      ],
    };
    const doc = buildResultsReport(tied, OPTIONS);
    const content = doc.content as { table?: { body: { text: string }[][] } }[];
    const studentsTable = content.filter((node) => node.table).at(-1)!.table!;

    expect(studentsTable.body.slice(1).map((row) => row[0]!.text)).toEqual(['1', '1', '—', '—']);
  });

  it('sets only the texts Plus Jakarta Sans can’t draw in Noto Sans', () => {
    const input: ResultsExport = {
      ...data,
      students: [{ ...data.students[0]!, name: 'Алексей Иванов' }, data.students[1]!],
    };
    const doc = buildResultsReport(input, OPTIONS);
    const content = doc.content as { table?: { body: { text: string; font?: string }[][] } }[];
    const studentsTable = content.filter((node) => node.table).at(-1)!.table!;
    const names = studentsTable.body.slice(1).map((row) => row[1]!);

    expect(names.map(({ text, font }) => ({ text, font }))).toEqual([
      { text: 'Алексей Иванов', font: 'NotoSans' },
      { text: 'Awa Ndiaye', font: undefined },
    ]);
  });
});
