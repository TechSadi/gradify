import { APP_NAME } from '@/config';
import { SHOW_PLANS } from '@/lib/features';

/** The homepage's text, word for word from the mockup. */
export const messages = {
  hero: {
    titleLead: 'Online exams,',
    title: 'made simple for teachers',
    description:
      'Create an exam in minutes or import one from PDF or Word. Share a code with your class, run it live or on a schedule, and get marked results the moment students submit.',
    teacherAction: 'Create a free teacher account',
    studentAction: "I'm a student, join an exam",
    hint: 'Students never need an account. They join with a code.',
  },
  glimpse: {
    title: 'My exams',
    action: '+ New exam',
    live: { title: 'Biology quiz', status: 'Live' },
    scheduled: { title: 'Chemistry test', status: 'Scheduled' },
    draft: { title: 'Algebra practice', status: 'Draft' },
  },
  steps: {
    title: 'From question paper to results in three steps',
    items: [
      {
        title: 'Create or import',
        description:
          'Write multiple choice, true/false and fill-in-the-blank questions, or import a PDF or Word paper and check it.',
      },
      {
        title: 'Share a code',
        description:
          'Run the exam live in class with a code and QR on the projector, or schedule it with a start and end time.',
      },
      {
        title: 'Get results instantly',
        description:
          'Answers are marked automatically. See scores, the hardest questions, and export to PDF or Excel.',
      },
    ],
  },
  features: {
    title: 'Everything you need to run fair exams',
    description:
      'Built for lecturers, teachers and tutors who want less admin and more trust in their results.',
    import: {
      title: 'Import from PDF or Word',
      description:
        'Upload existing papers, even scanned ones, and review every question before it goes live.',
    },
    modes: {
      title: 'Live or scheduled',
      description:
        'Start an exam in class with one click, or open it for a set window students can take from home.',
    },
    marking: {
      title: 'Automatic marking',
      description:
        'Multiple choice, true/false and fill-in-the-blank answers are graded the moment a student submits.',
    },
    shuffle: {
      title: 'Shuffle and fairness',
      description:
        'Randomise question and answer order for every student so neighbours see different papers.',
    },
    monitoring: {
      title: 'Browser monitoring',
      description:
        'See when students leave the exam tab or full screen, flagged clearly in your results.',
    },
    analytics: {
      title: 'Analytics and exports',
      description:
        'Score distribution, question difficulty and per-student results, ready to export to PDF or Excel.',
    },
  },
  students: {
    title: 'Students just need the code',
    description: `No sign-up, no passwords. Students open ${APP_NAME} on a phone or laptop, type the exam code and their name, and start. They see their score as soon as they submit.`,
    action: 'Try the student view',
  },
  faq: {
    title: 'Questions teachers ask',
    items: [
      {
        question: 'Do my students need an account?',
        answer:
          'No. Only teachers have accounts. Students join with the exam code or link, type their name, take the exam and see their score.',
      },
      {
        question: 'Can I use my existing exam papers?',
        answer: `Yes. Upload a PDF or Word file, including scanned papers. ${APP_NAME} turns it into questions, and you review each one before publishing.`,
      },
      {
        question: 'How do you stop cheating?',
        answer:
          'You can shuffle questions and answer options, and turn on browser monitoring that records when a student leaves the exam tab or full screen.',
      },
      {
        question: 'Is it free?',
        answer: `Yes, ${APP_NAME} is free for teachers${SHOW_PLANS ? ', with generous monthly limits' : ''}.`,
      },
    ],
  },
};
