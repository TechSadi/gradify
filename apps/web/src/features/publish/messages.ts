// Settings and publish copy (docs/design: StyleCExamSettings). What the mockup doesn't show was
// decided in step 2.5 (DESIGN-NOTES 2.2, row 13).

export const PUBLISH = {
  title: 'Settings and publish',
  eyebrow: (title: string) => `Exams / ${title}`,
  section: 'Exams',
  back: 'Back to questions',
  loading: 'Loading your exam…',
  loadFailed: 'We couldn’t load this exam',
  alwaysOn: 'Always on',
  mode: {
    title: 'How will students take it?',
    options: [
      { id: 'scheduled', label: 'Scheduled (homework or exam window)' },
      { id: 'live', label: 'Live in class' },
    ],
    opens: 'Opens',
    closes: 'Closes',
    scheduledHint:
      'Students can start any time in this window. Each student gets the full time limit, but never past the closing time.',
    liveHint:
      'You start the exam from the live view. Students join with a code or QR on the projector and wait until you press Start.',
    opensMissing: 'Choose when the exam opens.',
    closesMissing: 'Choose when the exam closes.',
  },
  timing: {
    title: 'Timing',
    limit: 'Time limit',
    limitHint: 'The server keeps time, so refreshing does not reset it',
    minutes: 'min',
    autoSubmit: 'Auto-submit when time runs out',
    autoSubmitHint: 'Students hear a short sound 1 minute before the end',
  },
  fairness: {
    title: 'Fairness and monitoring',
    questions: 'Shuffle question order',
    questionsHint: 'Every student sees the questions in a different order',
    options: 'Shuffle answer options',
    optionsHint: 'Options A to D are reordered for each student',
    monitoring: 'Browser monitoring',
    monitoringHint: 'Records when students leave the exam tab or full screen. No webcam.',
    levels: [
      { id: 'off', label: 'Off', hint: 'Nothing is recorded.' },
      {
        id: 'standard',
        label: 'Standard',
        hint: 'Records tab changes and extra devices, and blocks copy and paste.',
      },
      {
        id: 'strict',
        label: 'Strict',
        hint: 'Standard, plus full screen and one device at a time.',
      },
    ],
    violations: 'Auto-submit after this many violations',
    violationsHint: 'Leave it empty to never submit because of violations.',
    never: 'Never',
  },
  access: {
    title: 'Access',
    name: 'Students enter their full name',
    nameHint: 'No accounts. The name appears in your results',
    score: 'Show score after submitting',
    scoreHint: 'Students see only their score, not the answers',
    maximum: 'Maximum students',
    maximumHint: 'The most students who can join one session',
  },
  review: {
    title: 'Review and publish',
    ready: { scheduled: 'Schedule and time limit set', live: 'Time limit set' },
    locks:
      'Publishing locks this version. Later edits create a new version, so students who already started are not affected.',
    publish: 'Publish exam',
  },
  current: {
    live: 'This exam is live now',
    scheduled: (opens: string) => `This exam is already scheduled. It opens ${opens}`,
    code: (code: string) => `code ${code}`,
    again: 'Publishing again creates a separate session with a new code.',
  },
  published: {
    title: 'Published',
    opens: (date: string) => `Opens ${date}`,
    openUntil: (date: string) => `Open until ${date}`,
    lobby: 'Students can join now and wait for you to start',
    code: 'Exam code',
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'We couldn’t copy the link. Select it and copy it yourself.',
    qr: 'QR code of the exam link',
    share: 'Share the code or link with your students, or show the QR in class.',
    sessions: 'Go to sessions',
  },
} as const;
