import type { QuestionType } from '@gradify/shared';

// Builder copy (docs/design: StyleCBuilder). What the mockup doesn't show was decided in
// step 2.4 (DESIGN-NOTES 2.2, row 11).

const needs = (count: number, rest: string) =>
  `${count} ${count === 1 ? 'question needs' : 'questions need'} ${rest}`;
const has = (count: number, rest: string) =>
  `${count} ${count === 1 ? 'question has' : 'questions have'} ${rest}`;

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'Multiple choice',
  true_false: 'True / False',
  fill_blank: 'Fill in the blank',
};

export const BUILDER = {
  page: 'Exam builder',
  section: 'Exams',
  loading: 'Loading your exam…',
  loadFailed: 'We couldn’t load this exam',
  save: {
    saved: 'Draft · saved',
    saving: 'Draft · saving…',
    failed: 'Draft · not saved',
    retry: 'Try again',
  },
  changedElsewhere: 'This exam was changed in another tab. Here is the latest version.',
  settings: 'Settings',
  preview: 'Preview',
  publish: 'Publish',
  importQuestions: 'Import',
  soon: 'Coming soon',
  add: 'Add question',
  empty: {
    title: 'No questions yet',
    description: 'Add multiple choice, true/false or fill-in-the-blank questions.',
  },
} as const;

export const QUESTION = {
  label: (number: number) => `Question ${number}`,
  points: (points: number) => `${points} ${points === 1 ? 'pt' : 'pts'}`,
  noPoints: 'No points',
  imported: 'From PDF',
  noText: 'No question text yet',
  noOptionText: 'Empty option',
  correct: (number: number) => `Correct answer to question ${number}`,
  boolean: { true: 'True', false: 'False' },
  accepted: 'Accepted:',
  duplicate: (number: number) => `Duplicate question ${number}`,
  delete: (number: number) => `Delete question ${number}`,
  edit: 'Edit',
  done: 'Done',
  toggleEditor: (action: string, number: number) => `${action} question ${number}`,
  deleteDialog: {
    title: 'Delete this question?',
    description: (number: number) =>
      `Question ${number} and its answers will be deleted. You can’t undo this.`,
    confirm: 'Delete question',
  },
} as const;

export const EDITOR = {
  stem: 'Question text',
  blankHint: 'Show the blank with underscores, such as _____.',
  points: 'Points',
  explanation: 'Explanation',
  explanationHint: '(optional, only you see it)',
  options: 'Answer options',
  optionsHint: 'Tick the correct one.',
  option: (number: number) => `Option ${number}`,
  markCorrect: (number: number) => `Option ${number} is correct`,
  removeOption: (number: number) => `Remove option ${number}`,
  addOption: 'Add option',
  accepted: 'Accepted answers',
  acceptedHint: 'Add every spelling you would accept. Press Enter after each one.',
  acceptedFull: (max: number) => `You can accept up to ${max} answers.`,
  acceptedRepeated: 'That answer is already accepted.',
  addAccepted: 'Add answer',
  removeAccepted: (answer: string) => `Remove “${answer}”`,
  rules: 'When comparing answers',
  caseSensitive: 'Capital letters must match',
  ignoreAccents: 'Ignore accents',
  ignorePunctuation: 'Ignore punctuation',
  moveUp: 'Move up',
  moveDown: 'Move down',
} as const;

export const REORDER = {
  handle: (number: number) => `Reorder question ${number}`,
  role: 'sortable',
  instructions:
    'Press Space or Enter to pick up the question. Use the up and down arrow keys to move it, Space or Enter to drop it, and Escape to cancel.',
  pickedUp: (number: number) => `Picked up question ${number}.`,
  movedTo: (position: number, total: number) => `Now at position ${position} of ${total}.`,
  dropped: (position: number, total: number) => `Dropped at position ${position} of ${total}.`,
  cancelled: 'Cancelled. The question is back where it was.',
} as const;

export const CHECKLIST = {
  title: 'Publish checklist',
  ready: 'Ready to publish',
  toFix: (count: number) => `${count} ${count === 1 ? 'thing' : 'things'} to fix`,
  passed: 'Done:',
  failed: 'To fix:',
  text: { ok: 'Every question has text', failed: (n: number) => needs(n, 'text') },
  answers: {
    ok: 'Every question has a correct answer',
    failed: (n: number) => needs(n, 'an answer key'),
  },
  tooFewOptions: (n: number, min: number) => needs(n, `at least ${min} options`),
  tooManyOptions: (n: number, max: number) => has(n, `more than ${max} options`),
  emptyOptions: (n: number) => has(n, 'an empty option'),
  accepted: (n: number) => has(n, 'an accepted answer to fix'),
  points: (n: number, min: number, max: number) => needs(n, `points from ${min} to ${max}`),
  imported: 'Imported questions reviewed',
  time: 'Time limit and mode set',
} as const;

export const DELIVERY = {
  title: 'Delivery',
  mode: 'Mode',
  modes: { live: 'Live classroom', scheduled: 'Scheduled' },
  shuffleQuestions: 'Shuffle questions',
  shuffleOptions: 'Shuffle options',
  autoSubmit: 'Auto-submit at time limit',
  alwaysOn: 'Always on',
  allowLateJoin: 'Allow late joining',
} as const;

export const DETAILS = {
  title: 'Exam details',
  description: 'Students see the title and the instructions before they start.',
  cancel: 'Cancel',
  save: 'Save',
} as const;
