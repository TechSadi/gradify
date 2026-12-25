import type { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ATTEMPT_STATUS_LABELS, QUESTION_TYPE_LABELS, SUBMIT_REASON_LABELS } from '@gradify/shared';
import type {
  Content,
  ContentTable,
  ContentText,
  CustomTableLayout,
  TDocumentDefinitions,
} from 'pdfmake/interfaces';
import type { ExportStudent, ResultsExport } from '../../results/results.service';
import { MODE_LABELS, STATE_LABELS } from '../labels';
import { FONT_EXTRA_BOLD, fontFor, pdfEngine } from './engine';
import {
  binRange,
  formatCount,
  formatDateTime,
  formatDiscrimination,
  formatDuration,
  formatPercent,
  formatScore,
  formatWrongAnswer,
  NONE,
} from './format';
import { COLORS, CONTENT_WIDTH, FONT, PAGE, SIZES } from './theme';

export interface ResultsReportOptions {
  /** The teacher's IANA zone, for the start and generation times. */
  tz: string;
  now?: Date;
  /** APP_NAME, for the wordmark, the footer and the document's creator. */
  appName: string;
}

// Copy of the Results page (apps/web/src/features/results/messages.ts) where it has the words.
const COPY = {
  report: 'Results report',
  version: (versionNo: number) => `Version ${versionNo}`,
  started: (when: string, tz: string) => `Started ${when} (${tz})`,
  generated: (when: string) => `Generated ${when}`,
  stats: {
    submitted: 'Submitted',
    average: 'Average',
    median: 'Median',
    highest: 'Highest',
    averageTime: 'Average time',
  },
  distribution: { title: 'Score distribution', caption: 'Score (%) · number of students' },
  noSubmissions: 'No submissions yet',
  questions: {
    title: 'Questions',
    columns: [
      '#',
      'Question',
      'Type',
      'Correct',
      'Discrimination',
      'Avg time',
      'Most common wrong answer',
    ],
    discriminationLater: 'Discrimination shows once 10 students have submitted.',
  },
  students: {
    title: 'Students',
    columns: ['#', 'Student', 'Score', 'Percent', 'Time taken', 'How it ended'],
    empty: 'No students yet',
  },
  page: (current: number, count: number) => `Page ${current} of ${count}`,
} as const;

/** The logo tile (DESIGN-NOTES 10): a sky square with a white check, as in the app. */
const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
  `<rect width="32" height="32" rx="10" fill="${COLORS.sky}"/>` +
  '<g transform="translate(7.5 7.5) scale(0.7083)">' +
  '<path d="M20 6 9 17l-5-5" fill="none" stroke="#FFFFFF" stroke-width="2.8" ' +
  'stroke-linecap="round" stroke-linejoin="round"/></g></svg>';

const CHART_HEIGHT = 96;
const CARD_PADDING = 14;
const CARD_BORDER = 0.75;
const BAR_GAP = 6;

const caps = (text: string, extra: { color?: string } = {}): Content => ({
  text: text.toUpperCase(),
  fontSize: SIZES.caps,
  bold: true,
  color: COLORS.muted,
  characterSpacing: 0.6,
  ...extra,
});

/** A text cell of a table: always a text node, so a typed value is never read as anything else. */
type Cell = ContentText;

const heading = (text: string): ContentText => ({
  text,
  fontSize: SIZES.heading,
  bold: true,
  color: COLORS.foreground,
  margin: [0, 20, 0, 8],
});

/** pdfmake never splits a word, so a run this long may break anywhere instead of overflowing. */
const LONG_RUN = /\S{24,}/;

/**
 * Text someone typed (a title, a name, an answer) as a plain text node: never parsed as markup.
 * An unbroken run that couldn't fit its column may break anywhere, and a text with characters
 * Plus Jakarta Sans lacks is set in the fallback font.
 */
function plain(text: string): { text: string; wordBreak?: 'break-all'; font?: string } {
  const font = fontFor(text);
  return {
    text,
    ...(LONG_RUN.test(text) ? { wordBreak: 'break-all' as const } : {}),
    ...(font === undefined ? {} : { font }),
  };
}

/** A bordered box around `content`: a one-cell table, the only box pdfmake draws. */
function card(content: Content, fill: string = COLORS.white): ContentTable {
  return {
    table: { widths: ['*'], body: [[{ stack: [content], fillColor: fill }]] },
    layout: {
      hLineWidth: () => CARD_BORDER,
      vLineWidth: () => CARD_BORDER,
      hLineColor: () => COLORS.border,
      vLineColor: () => COLORS.border,
      paddingLeft: () => CARD_PADDING,
      paddingRight: () => CARD_PADDING,
      paddingTop: () => CARD_PADDING,
      paddingBottom: () => CARD_PADDING,
    },
  };
}

/** Header row on the surface colour, thin rules between rows, no vertical lines. */
const TABLE_LAYOUT: CustomTableLayout = {
  hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? CARD_BORDER : 0.5),
  vLineWidth: () => 0,
  hLineColor: () => COLORS.border,
  fillColor: (row) => (row === 0 ? COLORS.surface : row % 2 === 0 ? COLORS.optionGround : null),
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 5,
  paddingBottom: () => 5,
};

type Align = 'left' | 'right';

function table(
  columns: readonly string[],
  widths: (number | '*')[],
  align: Align[],
  rows: Cell[][],
): ContentTable {
  const header = columns.map((label, i): Cell => ({
    text: label.toUpperCase(),
    fontSize: SIZES.caps,
    bold: true,
    color: COLORS.foregroundSub,
    characterSpacing: 0.2,
    alignment: align[i] ?? 'left',
  }));
  return {
    table: {
      headerRows: 1,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      widths,
      body: [
        header,
        ...rows.map((cells) =>
          cells.map((cell, i): Cell => ({ alignment: align[i] ?? 'left', ...cell })),
        ),
      ],
    },
    layout: TABLE_LAYOUT,
  };
}

function header(data: ResultsExport, { tz, now, appName }: Required<ResultsReportOptions>) {
  const { session } = data.results;
  const meta = [
    MODE_LABELS[session.mode],
    STATE_LABELS[session.state],
    COPY.version(session.versionNo),
  ];
  if (data.startedAt !== null) meta.push(COPY.started(formatDateTime(data.startedAt, tz), tz));
  return [
    {
      columns: [
        { svg: LOGO_SVG, width: 22, height: 22 },
        {
          text: appName,
          font: FONT_EXTRA_BOLD,
          fontSize: SIZES.wordmark,
          color: COLORS.foreground,
          margin: [7, 4, 0, 0],
          width: '*',
        },
      ],
    },
    {
      canvas: [
        {
          type: 'line',
          x1: 0,
          y1: 0,
          x2: CONTENT_WIDTH,
          y2: 0,
          lineWidth: CARD_BORDER,
          lineColor: COLORS.border,
        },
      ],
      margin: [0, 12, 0, 16],
    },
    caps(COPY.report, { color: COLORS.skyText }),
    {
      ...plain(session.examTitle),
      fontSize: SIZES.title,
      bold: true,
      color: COLORS.foreground,
      lineHeight: 1.1,
      margin: [0, 4, 0, 6],
    },
    { text: meta.join(' · '), color: COLORS.foregroundSub },
    {
      text: COPY.generated(formatDateTime(now, tz)),
      fontSize: SIZES.small,
      color: COLORS.muted,
      margin: [0, 2, 0, 0],
    },
  ] satisfies Content[];
}

function summary(data: ResultsExport): Content {
  const { summary: s } = data.results;
  const stats = [
    [COPY.stats.submitted, `${formatCount(s.submitted)} / ${formatCount(s.participants)}`],
    [COPY.stats.average, formatPercent(s.averagePercent)],
    [COPY.stats.median, formatPercent(s.medianPercent)],
    [COPY.stats.highest, formatPercent(s.highestPercent)],
    [COPY.stats.averageTime, formatDuration(s.averageDurationSec)],
  ] as const;
  return {
    columns: stats.map(([label, value]) => ({
      width: '*',
      ...card(
        {
          stack: [
            caps(label),
            {
              text: value,
              fontSize: SIZES.stat,
              bold: true,
              color: COLORS.foreground,
              margin: [0, 5, 0, 0],
            },
          ],
        },
        COLORS.optionGround,
      ),
    })),
    columnGap: 8,
    margin: [0, 20, 0, 0],
  };
}

function distribution(data: ResultsExport): Content {
  const bins = data.results.distribution;
  if (data.results.summary.submitted === 0) {
    return {
      stack: [heading(COPY.distribution.title), emptyCard(COPY.noSubmissions)],
      unbreakable: true,
    };
  }
  const max = Math.max(...bins, 0);
  const inner = CONTENT_WIDTH - 2 * (CARD_PADDING + CARD_BORDER);
  const columnWidth = (inner - BAR_GAP * (bins.length - 1)) / bins.length;
  const barWidth = Math.min(columnWidth - 6, 34);
  const heightOf = (count: number) =>
    max === 0 || count === 0 ? 0 : Math.max(2, Math.round((count / max) * CHART_HEIGHT));

  const bars: Content = {
    columns: bins.map((count) => {
      const height = heightOf(count);
      return {
        width: '*',
        stack: [
          {
            text: formatCount(count),
            fontSize: SIZES.small,
            bold: true,
            color: count === 0 ? COLORS.muted : COLORS.foregroundSub,
            alignment: 'center',
            // Every column is CHART_HEIGHT plus one line tall, so the bars share a baseline.
            margin: [0, CHART_HEIGHT - height, 0, 3],
          },
          height === 0
            ? { text: '' }
            : {
                canvas: [
                  {
                    type: 'rect',
                    x: (columnWidth - barWidth) / 2,
                    y: 0,
                    w: barWidth,
                    h: height,
                    r: 2,
                    color: COLORS.sky,
                  },
                ],
              },
        ],
      };
    }),
    columnGap: BAR_GAP,
  };
  const baseline: Content = {
    canvas: [
      { type: 'line', x1: 0, y1: 0, x2: inner, y2: 0, lineWidth: 1, lineColor: COLORS.border },
    ],
  };
  const labels: Content = {
    columns: bins.map((_, i) => ({
      width: '*',
      text: binRange(i),
      fontSize: SIZES.caps,
      color: COLORS.muted,
      alignment: 'center',
    })),
    columnGap: BAR_GAP,
    margin: [0, 5, 0, 0],
  };
  const caption: Content = {
    text: COPY.distribution.caption,
    fontSize: SIZES.caps,
    color: COLORS.muted,
    alignment: 'center',
    margin: [0, 6, 0, 0],
  };
  return {
    stack: [heading(COPY.distribution.title), card({ stack: [bars, baseline, labels, caption] })],
    unbreakable: true,
  };
}

function emptyCard(text: string): Content {
  return card(
    { text, color: COLORS.foregroundSub, alignment: 'center', margin: [0, 10, 0, 10] },
    COLORS.optionGround,
  );
}

function questions(data: ResultsExport): Content[] {
  const list = data.results.questions;
  if (list.length === 0) return [];
  const muted = (text: string): Cell => (text === NONE ? { text, color: COLORS.muted } : { text });
  const rows = list.map((q): Cell[] => [
    { text: String(q.position), color: COLORS.muted },
    { ...plain(q.title), color: COLORS.foreground },
    { text: QUESTION_TYPE_LABELS[q.type], color: COLORS.foregroundSub },
    muted(formatPercent(q.percentCorrect)),
    muted(formatDiscrimination(q.discrimination)),
    muted(formatDuration(q.averageTimeSec)),
    {
      ...plain(formatWrongAnswer(q.type, q.commonWrongAnswer)),
      color: q.commonWrongAnswer === null ? COLORS.muted : COLORS.foreground,
    },
  ]);
  const content: Content[] = [
    { ...heading(COPY.questions.title), headlineLevel: 1 },
    table(
      COPY.questions.columns,
      [14, '*', 60, 40, 72, 40, 88],
      ['right', 'left', 'left', 'right', 'right', 'right', 'left'],
      rows,
    ),
  ];
  const someLater =
    data.results.summary.submitted > 0 && list.some((q) => q.discrimination === null);
  if (someLater) {
    content.push({
      text: COPY.questions.discriminationLater,
      fontSize: SIZES.small,
      color: COLORS.muted,
      margin: [0, 6, 0, 0],
    });
  }
  return content;
}

/** How the attempt ended for a submitted student; otherwise where it stands. */
function howItEnded(student: ExportStudent): Cell {
  if (student.status === 'submitted' && student.submitReason !== null) {
    const auto = student.submitReason !== 'student';
    return {
      text: SUBMIT_REASON_LABELS[student.submitReason],
      color: auto ? COLORS.warningText : COLORS.foregroundSub,
    };
  }
  const color = student.status === 'voided' ? COLORS.dangerText : COLORS.muted;
  return { text: ATTEMPT_STATUS_LABELS[student.status], color };
}

function students(data: ResultsExport): Content[] {
  const content: Content[] = [{ ...heading(COPY.students.title), headlineLevel: 1 }];
  if (data.students.length === 0) {
    content.push(emptyCard(COPY.students.empty));
    return content;
  }
  const rows = data.students.map((student): Cell[] => {
    const submitted = student.score !== null;
    const quiet = submitted ? COLORS.foreground : COLORS.muted;
    return [
      // The rank, as the Students tab's "#": shared on a tie, a dash until submitted.
      { text: student.rank === null ? NONE : String(student.rank), color: COLORS.muted },
      { ...plain(student.name), color: COLORS.foreground },
      { text: formatScore(student.score, data.maxScore), color: quiet },
      { text: formatPercent(student.percent), color: quiet, bold: submitted },
      { text: formatDuration(student.durationSec), color: quiet },
      howItEnded(student),
    ];
  });
  content.push(
    table(
      COPY.students.columns,
      [20, '*', 54, 46, 54, 150],
      ['right', 'left', 'right', 'right', 'right', 'left'],
      rows,
    ),
  );
  return content;
}

/**
 * The results report (docs/ARCHITECTURE.md, Exports): header, summary, score distribution,
 * questions and students, on A4 in Style C's light colours. Aggregates and totals only, never a
 * student's answer. Every name and title is a plain text node: nothing is parsed as markup.
 */
export function buildResultsReport(
  data: ResultsExport,
  { tz, now = new Date(), appName }: ResultsReportOptions,
): TDocumentDefinitions {
  const options = { tz, now, appName };
  const title = `${data.results.session.examTitle} · ${COPY.report}`;
  return {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [PAGE.margin, PAGE.margin, PAGE.margin, PAGE.margin + 14],
    info: { title, creator: appName, producer: appName, creationDate: now },
    defaultStyle: {
      font: FONT,
      fontSize: SIZES.body,
      color: COLORS.foreground,
      lineHeight: 1.2,
    },
    content: [
      ...header(data, options),
      summary(data),
      distribution(data),
      ...questions(data),
      ...students(data),
    ],
    footer: (currentPage, pageCount) => ({
      columns: [
        { text: `${appName} · ${COPY.report}`, alignment: 'left' },
        { text: COPY.page(currentPage, pageCount), alignment: 'right' },
      ],
      fontSize: SIZES.caps,
      color: COLORS.muted,
      margin: [PAGE.margin, 20, PAGE.margin, 0],
    }),
    // A section heading never ends a page alone.
    pageBreakBefore: (node, nodes) =>
      node.headlineLevel === 1 && nodes.getFollowingNodesOnPage().length === 0,
  };
}

/**
 * Streams the report into `stream` (an HTTP response). Resolves once the whole file is written
 * and the stream ended; rejects (and destroys the stream) if writing fails.
 */
export async function writeResultsReport(
  data: ResultsExport,
  stream: Writable,
  options: ResultsReportOptions,
): Promise<void> {
  const doc = await pdfEngine().createPdf(buildResultsReport(data, options)).getStream();
  const written = pipeline(doc, stream);
  doc.end();
  await written;
}
