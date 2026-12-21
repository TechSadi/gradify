import { MAX_STUDENTS_PER_SESSION } from '@gradify/shared';
import { formatCount } from '@/lib/format';

// Student join. Copy from the mockup: docs/design/Gradify interactive ui design.html,
// tpl-Join / tpl-JoinMobile, and the error table of tpl-Errors (states code, soon, closed, full).

export const JOIN = {
  page: 'Join an exam',
  step: (step: number) => `Step ${step} of 3`,
  code: {
    title: 'Student',
    intro: 'Enter the exam code your teacher gave you.',
    label: 'Exam code',
    placeholder: 'Exam code, e.g. 482 913',
    next: 'Next',
    note: 'No account needed. Your teacher may monitor this exam.',
    /** Not in the mockups: while the code from /j/[code] is being looked up. */
    checking: 'Looking for your exam…',
  },
  name: {
    found: 'EXAM FOUND',
    /** "Dr. A. Ndiaye · 15 questions · 15 minutes" */
    meta: (teacher: string, questions: number, minutes: number) =>
      `${teacher} · ${formatCount(questions, 'question')} · ${formatCount(minutes, 'minute')}`,
    label: 'Your full name',
    placeholder: 'As your teacher knows you',
    back: 'Back',
    join: 'Join exam',
  },
  lobby: {
    title: (name: string | null) => (name ? `You’re in, ${name}` : 'You’re in'),
    waiting: 'Waiting for your teacher to start the exam.',
    keepOpen: 'Keep this page open. It will begin automatically.',
    /** "38 students waiting": connected students, from lobby:count. */
    count: (waiting: number) => `${formatCount(waiting, 'student')} waiting`,
  },
  /** Not in the mockups (RATE_LIMITED): the API's message, plus when to try again. */
  retryIn: (seconds: number) =>
    seconds < 60
      ? `Try again in ${formatCount(seconds, 'second')}.`
      : `Try again in ${formatCount(Math.ceil(seconds / 60), 'minute')}.`,
} as const;

export const JOIN_ERRORS = {
  home: 'Go to homepage',
  notFound: {
    title: 'We couldn’t find that exam',
    body: 'Check the code with your teacher and try again. Codes are 6 digits, like 482 913.',
    action: 'Try another code',
  },
  notOpen: {
    title: 'This exam hasn’t opened yet',
    /** "Calculus II, Midterm opens on Friday 12 December at 09:00. Come back then with the same code." */
    body: (exam: string, opensAt: string | null) =>
      `${exam} opens${opensAt ? ` on ${opensAt}` : ' later'}. Come back then with the same code.`,
    /** When the API didn't say which exam. Not in the mockups. */
    unnamedExam: 'This exam',
    action: 'OK',
  },
  closed: {
    title: 'This exam is closed',
    body: 'The exam window has ended, so new answers can’t be submitted. Contact your teacher if you think this is a mistake.',
    action: 'Join a different exam',
  },
  /** Not in the mockups (step 3.8): a live exam under way with late joining off. */
  lateJoinOff: {
    title: 'This exam has already started',
    body: 'Your teacher turned off joining late, so you can’t join this exam now. Talk to your teacher if you think this is a mistake.',
    action: 'Join a different exam',
  },
  full: {
    title: 'This session is full',
    body: (limit: number = MAX_STUDENTS_PER_SESSION) =>
      `The exam has reached its limit of ${limit.toLocaleString('en')} students. Ask your teacher to open another session.`,
    action: 'Try again',
  },
} as const;
