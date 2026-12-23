import { COLORS, EmailFrame, type RenderedEmail, styles, toHtml } from './layout';

/**
 * Sent when an import reaches review or fails, if the teacher has "Import finished" on
 * (`notifyImportFinished`). The file name and exam title are the teacher's own text: React
 * escapes them in HTML.
 */

export interface ImportFinishedProps {
  appName: string;
  outcome: 'ready' | 'failed';
  /** Drafts found (ready) or kept from a failed run (failed; 0 when none). */
  questionCount: number;
  fileName: string;
  examTitle: string;
  /** APP_URL/exams/<examId>/import/<jobId> */
  reviewUrl: string;
}

const buttonStyle = {
  display: 'inline-block',
  margin: '0 0 20px',
  padding: '13px 24px',
  backgroundColor: COLORS.primary,
  borderRadius: 999,
  fontSize: 15,
  fontWeight: 700,
  color: COLORS.primaryText,
  textDecoration: 'none',
} as const;

const linkStyle = { ...styles.small, margin: 0, wordBreak: 'break-all' } as const;

const questions = (count: number) => `${count} ${count === 1 ? 'question' : 'questions'}`;

interface Copy {
  subject: string;
  lines: string[];
  button: string;
}

function copyOf({ outcome, questionCount, fileName, examTitle }: ImportFinishedProps): Copy {
  if (outcome === 'ready') {
    return {
      subject: 'Your questions are ready to review',
      lines: [
        `We found ${questions(questionCount)} in ${fileName} for ${examTitle}. Review them before they go into your exam.`,
      ],
      button: 'Review questions',
    };
  }
  return {
    subject: 'Your import didn’t finish',
    lines: [
      `We couldn’t finish reading ${fileName} for ${examTitle}.`,
      ...(questionCount > 0
        ? [`We kept the ${questions(questionCount)} found before it stopped.`]
        : []),
    ],
    button: 'Open the import',
  };
}

export function ImportFinished(props: ImportFinishedProps) {
  const copy = copyOf(props);
  return (
    <EmailFrame appName={props.appName} subject={copy.subject}>
      <h1 style={styles.heading}>{copy.subject}</h1>
      {copy.lines.map((line) => (
        <p key={line} style={styles.text}>
          {line}
        </p>
      ))}
      <a href={props.reviewUrl} style={buttonStyle}>
        {copy.button}
      </a>
      <p style={linkStyle}>
        Or paste this link into your browser: <a href={props.reviewUrl}>{props.reviewUrl}</a>
      </p>
    </EmailFrame>
  );
}

export function renderImportFinished(props: ImportFinishedProps): RenderedEmail {
  const copy = copyOf(props);
  const text = [
    copy.subject,
    '',
    ...copy.lines.flatMap((line) => [line, '']),
    `${copy.button}: ${props.reviewUrl}`,
    '',
    `— ${props.appName}`,
  ].join('\n');
  return { subject: copy.subject, html: toHtml(<ImportFinished {...props} />), text };
}
