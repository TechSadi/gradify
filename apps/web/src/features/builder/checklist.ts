import {
  type ExamIssue,
  type ExamIssueCode,
  MAX_MCQ_OPTIONS,
  MAX_QUESTION_POINTS,
  MIN_MCQ_OPTIONS,
  MIN_QUESTION_POINTS,
} from '@gradify/shared';
import { CHECKLIST } from './messages';

export interface ChecklistRow {
  ok: boolean;
  text: string;
}

type Topic =
  | 'exam'
  | 'text'
  | 'answers'
  | 'tooFewOptions'
  | 'tooManyOptions'
  | 'emptyOptions'
  | 'identicalOptions'
  | 'accepted'
  | 'points'
  | 'time';

/** Every code validateExam can return, so a new one can't go missing here. */
const TOPIC_OF: Record<ExamIssueCode, Topic> = {
  title_missing: 'exam',
  questions_missing: 'exam',
  too_many_questions: 'exam',
  stem_missing: 'text',
  correct_missing: 'answers',
  accepted_missing: 'answers',
  too_few_options: 'tooFewOptions',
  too_many_options: 'tooManyOptions',
  option_empty: 'emptyOptions',
  options_identical: 'identicalOptions',
  too_many_accepted: 'accepted',
  accepted_too_long: 'accepted',
  accepted_empty: 'accepted',
  points_invalid: 'points',
  time_limit_invalid: 'time',
};

interface ExamParts {
  questionCount: number;
  hasImported: boolean;
  /** The last row, while the exam's own time limit is fine. Publishing has a schedule too. */
  timing?: ChecklistRow;
}

/**
 * The rows of the Publish checklist. The mockup's rows are always there, ticked or not; the
 * other problems have a row only while they exist.
 */
export function checklistRows(
  issues: readonly ExamIssue[],
  { questionCount, hasImported, timing = { ok: true, text: CHECKLIST.time } }: ExamParts,
): ChecklistRow[] {
  const about = (topic: Topic) => issues.filter(({ code }) => TOPIC_OF[code] === topic);
  const questionsWith = (topic: Topic) =>
    new Set(about(topic).map(({ questionId }) => questionId)).size;
  const messagesOf = (topic: Topic) =>
    about(topic).map(({ message }): ChecklistRow => ({ ok: false, text: message }));
  const always = (topic: Topic, text: { ok: string; failed: (count: number) => string }) => {
    const count = questionsWith(topic);
    return { ok: count === 0, text: count === 0 ? text.ok : text.failed(count) };
  };
  const onlyFailed = (topic: Topic, text: (count: number) => string): ChecklistRow[] => {
    const count = questionsWith(topic);
    return count === 0 ? [] : [{ ok: false, text: text(count) }];
  };

  const time = messagesOf('time');
  return [
    ...messagesOf('exam'),
    ...(questionCount > 0
      ? [always('text', CHECKLIST.text), always('answers', CHECKLIST.answers)]
      : []),
    ...onlyFailed('tooFewOptions', (count) => CHECKLIST.tooFewOptions(count, MIN_MCQ_OPTIONS)),
    ...onlyFailed('tooManyOptions', (count) => CHECKLIST.tooManyOptions(count, MAX_MCQ_OPTIONS)),
    ...onlyFailed('emptyOptions', CHECKLIST.emptyOptions),
    ...messagesOf('identicalOptions'),
    ...onlyFailed('accepted', CHECKLIST.accepted),
    ...onlyFailed('points', (count) =>
      CHECKLIST.points(count, MIN_QUESTION_POINTS, MAX_QUESTION_POINTS),
    ),
    ...(hasImported ? [{ ok: true, text: CHECKLIST.imported }] : []),
    ...(time.length > 0 ? time : [timing]),
  ];
}
