import { studentSessionInfoSchema } from '@gradify/shared';
import { type StudentSessionRow, toStudentSessionInfo } from './student.serializer';

const row = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d',
  joinCode: '482913',
  mode: 'scheduled',
  state: 'scheduled',
  opensAt: new Date('2026-12-01T09:00:00Z'),
  closesAt: new Date('2026-12-01T11:00:00Z'),
  endsAt: null,
  endedAt: null,
  createdAt: new Date('2026-11-30T09:00:00Z'),
  timeLimitSec: 1800,
  maxStudents: 150,
  settings: { allowLateJoin: true, monitoring: 'strict' },
  version: {
    questionCount: 2,
    snapshot: {
      title: 'Data Structures',
      questions: [{ id: 'q1', correct: { value: true }, matchRules: {}, explanation: 'secret' }],
    },
  },
  owner: { name: 'Dr. Mensah' },
} as unknown as StudentSessionRow;

describe('toStudentSessionInfo', () => {
  it('builds what a student may see, in the state at now', () => {
    const info = toStudentSessionInfo(row, Date.parse('2026-12-01T10:00:00Z'));

    expect(studentSessionInfoSchema.parse(info)).toEqual({
      sessionId: row.id,
      joinCode: '482913',
      mode: 'scheduled',
      state: 'open',
      examTitle: 'Data Structures',
      teacherName: 'Dr. Mensah',
      questionCount: 2,
      timeLimitSec: 1800,
      opensAt: '2026-12-01T09:00:00.000Z',
      closesAt: '2026-12-01T11:00:00.000Z',
    });
  });

  it('never carries answers, settings or limits', () => {
    const json = JSON.stringify(toStudentSessionInfo(row, Date.now()));

    for (const secret of ['correct', 'secret', 'matchRules', 'monitoring', 'maxStudents', 'q1']) {
      expect(json).not.toContain(secret);
    }
  });
});
