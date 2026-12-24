import type { Writable } from 'node:stream';
import {
  ATTEMPT_STATUS_LABELS,
  QUESTION_TYPE_LABELS,
  type SessionMode,
  type SessionState,
  SUBMIT_REASON_LABELS,
} from '@gradify/shared';
import ExcelJS from 'exceljs';
import type { ExportStudent, ResultsExport } from '../../results/results.service';
import { toWallClock } from '../timezone';
import { escapeCell } from './escapeCell';

const FORMAT = {
  points: '0.##',
  percent: '0%',
  dateTime: 'yyyy-mm-dd hh:mm',
  duration: '[h]:mm:ss',
  discrimination: '0.00',
} as const;

/** The Results page's names for the modes. */
const MODE_LABELS: Record<SessionMode, string> = { live: 'Live classroom', scheduled: 'Scheduled' };
const STATE_LABELS: Record<SessionState, string> = {
  lobby: 'Lobby',
  running: 'Running',
  paused: 'Paused',
  scheduled: 'Scheduled',
  open: 'Open',
  ended: 'Ended',
};

type Value = string | number | Date | null;
/** A cell: its value and, for numbers and dates, the format Excel shows it in. */
type Cell = Value | { value: Value; numFmt: string };

interface Column {
  header: string;
  width: number;
}

const percentOf = (percent: number | null) => (percent === null ? null : percent / 100);
const daysOf = (seconds: number | null) => (seconds === null ? null : seconds / 86_400);

function addSheet(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  name: string,
  columns: Column[],
  rows: Cell[][],
): void {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
  });
  sheet.columns = columns.map(({ width }) => ({ width }));

  const header = sheet.addRow(columns.map(({ header: text }) => escapeCell(text)));
  header.font = { bold: true };
  header.commit();

  for (const cells of rows) {
    const row = sheet.addRow([]);
    cells.forEach((cell, index) => {
      const target = row.getCell(index + 1);
      const { value, numFmt } =
        cell !== null && typeof cell === 'object' && !(cell instanceof Date)
          ? cell
          : { value: cell, numFmt: undefined };
      if (value === null) return;
      // Every string goes through escapeCell: nothing a student typed can run as a formula.
      target.value = escapeCell(value);
      if (numFmt !== undefined) target.numFmt = numFmt;
    });
    row.commit();
  }
  sheet.commit();
}

function howItEnded(student: ExportStudent): string {
  return student.status === 'submitted' && student.submitReason !== null
    ? SUBMIT_REASON_LABELS[student.submitReason]
    : ATTEMPT_STATUS_LABELS[student.status];
}

/**
 * Streams the results workbook (docs/ARCHITECTURE.md, Exports) into `stream`: "Students",
 * "Questions" and "Summary". Times are the wall clock of `tz`, named on the Summary sheet.
 * No monitoring column (decided in step 5.4) and never a per-question answer of a student.
 * Resolves once the whole file has been written; the stream is ended.
 */
export async function writeResultsWorkbook(
  data: ResultsExport,
  stream: Writable,
  { tz, now = new Date() }: { tz: string; now?: Date },
): Promise<void> {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useSharedStrings: false,
    useStyles: true,
  });
  const at = (date: Date | null): Cell =>
    date === null ? null : { value: toWallClock(date, tz), numFmt: FORMAT.dateTime };
  const percent = (value: number | null): Cell => ({
    value: percentOf(value),
    numFmt: FORMAT.percent,
  });
  const duration = (seconds: number | null): Cell => ({
    value: daysOf(seconds),
    numFmt: FORMAT.duration,
  });
  const { session, summary, questions } = data.results;

  addSheet(
    workbook,
    'Students',
    [
      { header: 'Name', width: 32 },
      { header: `Score (out of ${data.maxScore})`, width: 18 },
      { header: 'Percent', width: 10 },
      { header: 'Started', width: 18 },
      { header: 'Submitted', width: 18 },
      { header: 'Time taken', width: 12 },
      { header: 'How it ended', width: 40 },
    ],
    data.students.map((student) => [
      student.name,
      { value: student.score, numFmt: FORMAT.points },
      percent(student.percent),
      at(student.startedAt),
      at(student.submittedAt),
      duration(student.durationSec),
      howItEnded(student),
    ]),
  );

  addSheet(
    workbook,
    'Questions',
    [
      { header: 'Number', width: 10 },
      { header: 'Type', width: 20 },
      { header: '% correct', width: 12 },
      { header: 'Discrimination', width: 16 },
      { header: 'Most common wrong answer', width: 40 },
    ],
    questions.map((question) => [
      question.position,
      QUESTION_TYPE_LABELS[question.type],
      percent(question.percentCorrect),
      { value: question.discrimination, numFmt: FORMAT.discrimination },
      question.commonWrongAnswer,
    ]),
  );

  addSheet(
    workbook,
    'Summary',
    [
      { header: 'Item', width: 16 },
      { header: 'Value', width: 40 },
    ],
    [
      ['Exam', session.examTitle],
      ['Mode', MODE_LABELS[session.mode]],
      ['Version', session.versionNo],
      ['State', STATE_LABELS[session.state]],
      ['Started', at(data.startedAt)],
      ['Ended', at(session.endedAt === null ? null : new Date(session.endedAt))],
      ['Time zone', tz],
      ['Students', summary.participants],
      ['Submitted', summary.submitted],
      ['Average', percent(summary.averagePercent)],
      ['Median', percent(summary.medianPercent)],
      ['Highest', percent(summary.highestPercent)],
      ['Average time', duration(summary.averageDurationSec)],
      ['Generated', at(now)],
    ],
  );

  await workbook.commit();
}
