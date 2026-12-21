import { sessionListItemSchema } from '@gradify/shared';
import { type SessionListRow, toSessionListItem } from './sessions.list.serializer';

const NOW = Date.parse('2026-12-16T12:00:00Z');

const row: SessionListRow = {
  id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b',
  examId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c',
  mode: 'live',
  state: 'running',
  joinCode: '482913',
  opensAt: null,
  closesAt: null,
  startedAt: new Date('2026-12-16T11:50:00Z'),
  endsAt: new Date('2026-12-16T12:20:00Z'),
  pausedAt: null,
  endedAt: null,
  maxStudents: 150,
  createdAt: new Date('2026-12-16T11:40:00Z'),
  exam: { title: 'Data Structures — Quiz 3', course: 'CS 201' },
  _count: { participants: 38, attempts: 21 },
};

describe('toSessionListItem', () => {
  it('returns exactly the fields of the shared schema, with the counts', () => {
    const item = toSessionListItem(row, NOW);

    expect(sessionListItemSchema.parse(item)).toEqual(item);
    expect(item).toEqual({
      id: row.id,
      examId: row.examId,
      examTitle: 'Data Structures — Quiz 3',
      course: 'CS 201',
      mode: 'live',
      state: 'running',
      joinCode: '482913',
      opensAt: null,
      closesAt: null,
      startedAt: '2026-12-16T11:50:00.000Z',
      endsAt: '2026-12-16T12:20:00.000Z',
      pausedAt: null,
      endedAt: null,
      maxStudents: 150,
      joinedCount: 38,
      submittedCount: 21,
      createdAt: '2026-12-16T11:40:00.000Z',
    });
  });

  it('gives the state at now, not the stored one', () => {
    const scheduled = {
      ...row,
      mode: 'scheduled',
      state: 'scheduled',
      startedAt: null,
      endsAt: null,
      opensAt: new Date('2026-12-16T11:00:00Z'),
      closesAt: new Date('2026-12-16T13:00:00Z'),
    } as const;

    expect(toSessionListItem(scheduled, NOW).state).toBe('open');
    expect(toSessionListItem(scheduled, Date.parse('2026-12-16T10:00:00Z')).state).toBe(
      'scheduled',
    );
    expect(toSessionListItem({ ...row, endsAt: new Date(NOW - 1) }, NOW).state).toBe('ended');
  });

  it('hides the join code once the session has ended, stored or not', () => {
    const ended = { ...row, state: 'ended', endedAt: new Date(NOW - 60_000) } as const;
    expect(toSessionListItem(ended, NOW).joinCode).toBeNull();
    expect(toSessionListItem(ended, NOW).endedAt).toBe('2026-12-16T11:59:00.000Z');

    const closedWindow = {
      ...row,
      mode: 'scheduled',
      state: 'open',
      opensAt: new Date(NOW - 7_200_000),
      closesAt: new Date(NOW - 1),
    } as const;
    expect(toSessionListItem(closedWindow, NOW)).toMatchObject({ state: 'ended', joinCode: null });
  });

  it('has no course when the exam has none', () => {
    expect(toSessionListItem({ ...row, exam: { ...row.exam, course: null } }, NOW).course).toBe(
      null,
    );
  });
});
