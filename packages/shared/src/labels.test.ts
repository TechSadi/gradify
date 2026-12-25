import { describe, expect, it } from 'vitest';
import { ATTEMPT_STATUS_LABELS, QUESTION_TYPE_LABELS, SUBMIT_REASON_LABELS } from './labels';
import { QUESTION_TYPES } from './schemas/question';
import { ATTEMPT_STATUSES, SUBMIT_REASONS } from './schemas/student';

describe('labels', () => {
  it('names how an attempt ended, as the submissions page does', () => {
    expect(Object.keys(SUBMIT_REASON_LABELS).sort()).toEqual([...SUBMIT_REASONS].sort());
    expect(SUBMIT_REASON_LABELS).toEqual({
      student: 'Submitted',
      time_up: 'Time ran out (auto-submitted)',
      teacher_ended: 'Ended by teacher',
      window_closed: 'Window closed (auto-submitted)',
      violations: 'Too many monitoring events (auto-submitted)',
    });
  });

  it('names every attempt status', () => {
    expect(Object.keys(ATTEMPT_STATUS_LABELS).sort()).toEqual([...ATTEMPT_STATUSES].sort());
    expect(ATTEMPT_STATUS_LABELS).toEqual({
      not_started: 'Not started',
      in_progress: 'In progress',
      submitted: 'Submitted',
      voided: 'Voided',
    });
  });

  it('names every question type, as the builder does', () => {
    expect(Object.keys(QUESTION_TYPE_LABELS).sort()).toEqual([...QUESTION_TYPES].sort());
    expect(QUESTION_TYPE_LABELS).toEqual({
      mcq: 'Multiple choice',
      true_false: 'True / False',
      fill_blank: 'Fill in the blank',
    });
  });
});
