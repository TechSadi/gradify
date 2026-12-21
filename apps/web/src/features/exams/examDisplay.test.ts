import type { ExamDTO } from '@gradify/shared';
import { describe, expect, it } from 'vitest';
import { EXAM, examWith } from '@/test/fixtures';
import { actionOf, activityOf, dateOf, filterExams, modeOf } from './examDisplay';

const NOW = new Date(2026, 11, 9, 19, 5);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();

const draft: ExamDTO = { ...EXAM, updatedAt: at(9, 17) };
const live = examWith(
  { status: 'live' },
  { id: 's1', state: 'running', startedAt: at(9, 14), joinedCount: 38, attemptCount: 38 },
);
const scheduled = examWith(
  { status: 'scheduled' },
  { mode: 'scheduled', state: 'scheduled', opensAt: at(11, 9), closesAt: at(11, 11) },
);
const closed = examWith({ status: 'closed' }, { id: 's2', endedAt: at(2, 15), attemptCount: 41 });
/** Its old session was cleaned up. */
const cleaned: ExamDTO = { ...draft, status: 'closed' };

describe('an exam on its card', () => {
  it.each([
    ['draft', draft, 'Not set', 'Not published', 'Edited 2 h ago'],
    ['live', live, 'Live classroom', '38 joined', 'Today, 14:00'],
    ['scheduled', scheduled, 'Scheduled', 'Opens Fri', 'Fri 11 Dec, 09:00'],
    ['closed', closed, 'Live classroom', '41 attempts', '2 Dec'],
    ['closed without a session', cleaned, 'Not set', '0 attempts', 'Edited 2 h ago'],
  ])('%s', (_name, exam, mode, activity, date) => {
    expect([modeOf(exam), activityOf(exam, NOW), dateOf(exam, NOW)]).toEqual([
      mode,
      activity,
      date,
    ]);
  });

  it('waits in the lobby', () => {
    expect(dateOf(examWith({ status: 'live' }, { state: 'lobby' }), NOW)).toBe('Not started yet');
  });

  it('has been open since its window opened', () => {
    const open = examWith(
      { status: 'live' },
      { mode: 'scheduled', state: 'open', opensAt: at(9, 8) },
    );
    expect(dateOf(open, NOW)).toBe('Today, 08:00');
  });

  it('closed with its window when nobody ended it', () => {
    const over = examWith({ status: 'closed' }, { mode: 'scheduled', closesAt: at(3, 11) });
    expect(dateOf(over, NOW)).toBe('3 Dec');
  });
});

describe('actionOf', () => {
  it.each([
    ['draft', draft, 'Continue editing', `/exams/${EXAM.id}/edit`],
    ['scheduled', scheduled, 'Publish again', `/exams/${EXAM.id}/publish`],
    ['live', live, 'Open live view', '/sessions/s1/live'],
    ['closed', closed, 'View results', '/sessions/s2/results'],
    ['closed without a session', cleaned, 'Continue editing', `/exams/${EXAM.id}/edit`],
  ])('%s', (_name, exam, label, href) => {
    expect(actionOf(exam)).toEqual({ label, href });
  });
});

describe('filterExams', () => {
  const economics = { ...draft, id: '2', title: 'Économie, Semaine 6', course: 'ECON 101' };
  const noCourse = { ...live, id: '3', title: 'Quiz', course: null };
  const exams = [draft, economics, noCourse];

  it('keeps the order and everything by default', () => {
    expect(filterExams(exams, 'all')).toEqual(exams);
  });

  it('filters by status', () => {
    expect(filterExams(exams, 'live')).toEqual([noCourse]);
    expect(filterExams(exams, 'closed')).toEqual([]);
  });

  it.each([
    ['  chem  ', [draft]],
    ['econ', [economics]],
    ['ECONOMIE 101', [economics]],
    ['chem quiz', []],
  ])('searches titles and courses for "%s"', (search, expected) => {
    expect(filterExams(exams, 'all', search)).toEqual(expected);
  });

  it('combines both', () => {
    expect(filterExams(exams, 'live', 'chem')).toEqual([]);
  });
});
