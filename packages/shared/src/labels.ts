import type { QuestionType } from './schemas/question';
import type { AttemptStatus, SubmitReason } from './types/realtime';

// Copy shared by the web pages and the exports, so a sheet says what the page says.

/** How a submitted attempt ended (the submissions page's endings). */
export const SUBMIT_REASON_LABELS: Record<SubmitReason, string> = {
  student: 'Submitted',
  time_up: 'Time ran out (auto-submitted)',
  teacher_ended: 'Ended by teacher',
  window_closed: 'Window closed (auto-submitted)',
  violations: 'Too many monitoring events (auto-submitted)',
};

/** An attempt's status, in place of how it ended for a student who hasn't submitted. */
export const ATTEMPT_STATUS_LABELS: Record<AttemptStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  voided: 'Voided',
};

/** The builder's names for the question types. */
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'Multiple choice',
  true_false: 'True / False',
  fill_blank: 'Fill in the blank',
};
