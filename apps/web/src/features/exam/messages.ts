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
  /**
   * Under "Connection lost, reconnecting…" (mockup StyleCErrors, Offline). The title and
   * "Retry now" are the same for the teacher: see ConnectionBanner.
   */
  connectionLost:
    'Don’t worry, your answers are saved and your timer is kept on the server. Stay on this page.',
  /** After Submit exam or at zero, while the answers are sent and the exam submitted. */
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
  /** Not in the mockups (step 3.3): above the exam when a live student joined after the start. */
  lateJoin: 'You joined late, so you have less time. The exam ends at the same time for everyone.',
  /** Not in the mockups (step 3.2): over the exam while the teacher has paused it. */
  paused: {
    title: 'Paused by your teacher',
    body: 'Your timer is stopped. The exam continues when your teacher resumes it.',
  },
  /** Not in the mockups (step 6.1): full screen in Strict, and blocked copies and pastes. */
  monitoring: {
    /** A live exam, or a refresh: there was no Start click to ask in. */
    first: { title: 'This exam runs in full screen', action: 'Go full screen' },
    left: {
      title: 'Return to full screen to continue',
      body: 'Your timer is still running.',
      action: 'Return to full screen',
    },
    unavailable: 'This browser can’t show the exam in full screen. You can continue without it.',
    copyOff: 'Copy and paste are turned off in this exam.',
  },
} as const;

/** /exam/[code]/done (mockup StyleCSubmitted; DESIGN-NOTES 4.6 Result; SOCKET-EVENTS reconnect). */
export const STUDENT_DONE = {
  submitting: {
    title: 'Submitting your answers…',
    body: 'Please keep this tab open for a moment.',
  },
  timeUp: {
    title: 'Time’s up',
    body: 'Your answers were submitted automatically when the timer reached zero.',
  },
  /** Not in the mockups (step 6.1): Strict submitted the exam after too many violations. */
  violations: {
    title: 'Your exam was submitted',
    body: 'It was submitted automatically because you left the exam too many times.',
  },
  /** Without the joined name (a new tab), the greeting has no name. */
  submitted: (name: string | null) =>
    name ? `Submitted. Well done, ${name}!` : 'Submitted. Well done!',
  examLine: (examTitle: string, teacherName: string) => `${examTitle} · ${teacherName}`,
  yourScore: 'YOUR SCORE',
  outOf: (maxScore: string) => ` / ${maxScore}`,
  percent: (percent: number) => `${percent}%`,
  /** What screen readers hear for the score box. */
  scoreLabel: (score: string, maxScore: string, percent: number) =>
    `${score} / ${maxScore} · ${percent}%`,
  footer: 'Your teacher will share the answers and feedback. You can close this tab now.',
  dropped: 'Some answers were not saved because the connection was lost after time ran out.',
} as const;
