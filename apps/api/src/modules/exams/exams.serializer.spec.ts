import { DEFAULT_DELIVERY, examDetailSchema, examSchema } from '@gradify/shared';
import { type ExamDetailRow, type ExamRow, toExamDetailDTO, toExamDTO } from './exams.serializer';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const EXAM_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c';

const row: ExamRow = {
  id: EXAM_ID,
  title: 'Data Structures — Quiz 3',
  course: 'CS 201',
  timeLimitSec: 900,
  status: 'published',
  createdAt: new Date('2026-12-15T10:00:00Z'),
  updatedAt: new Date('2026-12-15T11:00:00Z'),
  _count: { questions: 15 },
  sessions: [
    {
      id: SESSION_ID,
      mode: 'scheduled',
      // Stored before the window opened; the answer follows the clock.
      state: 'scheduled',
      joinCode: '482913',
      opensAt: new Date('2026-12-16T11:00:00Z'),
      closesAt: new Date('2026-12-16T13:00:00Z'),
      startedAt: null,
      endsAt: null,
      endedAt: null,
      createdAt: new Date('2026-12-15T11:00:00Z'),
      _count: { participants: 38, attempts: 21 },
    },
  ],
};

describe('toExamDTO', () => {
  it('returns exactly the fields of the shared exam schema', () => {
    const dto = toExamDTO(row, NOW);

    expect(examSchema.parse(dto)).toEqual(dto);
    expect(dto).toEqual({
      id: EXAM_ID,
      title: 'Data Structures — Quiz 3',
      course: 'CS 201',
      timeLimitSec: 900,
      status: 'live',
      questionCount: 15,
      session: {
        id: SESSION_ID,
        mode: 'scheduled',
        state: 'open',
        joinCode: '482913',
        opensAt: '2026-12-16T11:00:00.000Z',
        closesAt: '2026-12-16T13:00:00.000Z',
        startedAt: null,
        endedAt: null,
        joinedCount: 38,
        attemptCount: 21,
      },
      createdAt: '2026-12-15T10:00:00.000Z',
      updatedAt: '2026-12-15T11:00:00.000Z',
    });
  });

  it('has no session for a draft', () => {
    expect(toExamDTO({ ...row, status: 'draft', sessions: [] }, NOW)).toMatchObject({
      status: 'draft',
      session: null,
    });
  });

  it('copies only listed fields', () => {
    const leaky = { ...row, ownerId: 'someone', draftRevision: 4, defaultSettings: {} };

    expect(toExamDTO(leaky, NOW)).toEqual(toExamDTO(row, NOW));
  });
});

describe('toExamDetailDTO', () => {
  it('adds the instructions, the delivery settings and the questions', () => {
    const detail: ExamDetailRow = {
      ...row,
      instructions: 'No calculators.',
      defaultSettings: { mode: 'scheduled', monitoring: 'strict' },
      questions: [],
    };
    const dto = toExamDetailDTO(detail, NOW);

    expect(examDetailSchema.parse(dto)).toEqual(dto);
    expect(dto).toEqual({
      ...toExamDTO(row, NOW),
      instructions: 'No calculators.',
      delivery: { ...DEFAULT_DELIVERY, mode: 'scheduled', monitoring: 'strict' },
      questions: [],
    });
  });
});
