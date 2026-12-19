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
  /** The timer's screen-reader announcements, only at 5 min, 1 min and 0 (DESIGN-NOTES 11). */
  announce: {
    fiveMinutes: '5 minutes left',
    oneMinute: '1 minute left',
    timeUp: 'Time’s up',
  },
  /** The toast with the one-minute chime (DESIGN-NOTES 8). */
  oneMinuteToast: '1 minute left',
  mute: 'Mute sound',
  unmute: 'Unmute sound',
  /** The header's save status (DESIGN-NOTES 4.6, ARCHITECTURE Autosave). */
  save: {
    saved: 'Saved',
    saving: 'Saving…',
    offline: 'Offline · answers saved on this device',
    /** Shown instead of `offline` on phones; screen readers still hear the long one. */
    offlineShort: 'Offline',
  },
  /** After Submit exam or at zero. The submit call comes with the submit step. */
  submitting: 'Submitting your answers…',
  loading: 'Loading your exam…',
  loadFailed: 'We couldn’t load your exam',
  retry: 'Try again',
  /** Proposed copy for the Start screen (no mockup; recorded in DESIGN-NOTES 4.6). */
  start: {
    timeLimit: (minutes: number) => `Time limit: ${minutes} min`,
    closesAt: (time: string) => `closes at ${time}`,
    closesOn: (dayAndTime: string) => `closes on ${dayAndTime}`,
    instructions: 'Instructions',
    timerNote: 'The timer starts when you press Start exam.',
    action: 'Start exam',
  },
  /** The review dialog before submitting. */
  submit: {
    title: 'Submit your exam?',
    answered: (answered: number, total: number) => `${answered} of ${total} answered`,
    unanswered: (count: number) => `${count} unanswered`,
    flagged: (count: number) => `${count} flagged`,
    allAnswered: 'You have answered every question.',
    jump: (number: number) => `Question ${number}`,
    note: 'You can’t change your answers after you submit.',
    confirm: 'Submit exam',
    cancel: 'Keep working',
  },
  /** No session or token in this tab (SOCKET-EVENTS, UNAUTHENTICATED). */
  rejoin: {
    title: 'Join the exam again',
    body: 'Your exam link has expired. Join again with the code.',
    action: 'Join again',
  },
  /** PARTICIPANT_REPLACED (SOCKET-EVENTS). */
  replaced: {
    title: 'This tab is closed',
    body: 'You continued on another device. This tab is closed.',
  },
} as const;
