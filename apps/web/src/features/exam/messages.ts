import type { QuestionType } from '@gradify/shared';

// Student exam copy (docs/design: StyleCExam; the button labels are DESIGN-NOTES 4.6).

export const STUDENT_EXAM = {
  position: (number: number, total: number) => `Question ${number} of ${total}`,
  types: {
    mcq: 'Multiple choice',
    true_false: 'True / False',
    fill_blank: 'Fill in the blank',
  } satisfies Record<QuestionType, string>,
  boolean: { true: 'True', false: 'False' },
  flag: 'Flag for review',
  flagged: 'Flagged',
  yourAnswer: 'Your answer',
  answerPlaceholder: 'Type your answer',
  previous: 'Previous',
  next: 'Next',
  review: 'Review and submit',
  timeLeft: 'Time left',
  answered: 'Questions answered',
  navigator: 'Question navigator',
  navigate: (number: number, isAnswered: boolean, isFlagged: boolean) =>
    `Question ${number}, ${isAnswered ? 'answered' : 'not answered'}${isFlagged ? ', flagged' : ''}`,
  monitored: 'Monitored exam · tab changes are recorded',
} as const;
