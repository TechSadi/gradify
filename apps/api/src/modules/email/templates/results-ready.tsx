import { EmailFrame, type RenderedEmail, styles, toHtml } from './layout';

/**
 * Sent when a scheduled exam's window closes by itself, if the teacher has "Results are ready"
 * on (`notifyResultsReady`) and a student started. No counts or scores: the last answers may
 * still be in their grace period. The exam title is the teacher's own text: React escapes it
 * in HTML.
 */

export interface ResultsReadyProps {
  appName: string;
  examTitle: string;
  /** APP_URL/sessions/<sessionId>/results */
  resultsUrl: string;
}

const subject = 'Your results are ready';
const button = 'View results';
const lineOf = (examTitle: string) =>
  `${examTitle} has closed. Open the results to see the scores and how each question went.`;

export function ResultsReady({ appName, examTitle, resultsUrl }: ResultsReadyProps) {
  return (
    <EmailFrame appName={appName} subject={subject}>
      <h1 style={styles.heading}>{subject}</h1>
      <p style={styles.text}>{lineOf(examTitle)}</p>
      <a href={resultsUrl} style={styles.button}>
        {button}
      </a>
      <p style={styles.link}>
        Or paste this link into your browser: <a href={resultsUrl}>{resultsUrl}</a>
      </p>
    </EmailFrame>
  );
}

export function renderResultsReady(props: ResultsReadyProps): RenderedEmail {
  const text = [
    subject,
    '',
    lineOf(props.examTitle),
    '',
    `${button}: ${props.resultsUrl}`,
    '',
    `— ${props.appName}`,
  ].join('\n');
  return { subject, html: toHtml(<ResultsReady {...props} />), text };
}
