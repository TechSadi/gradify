import type { SessionListItem } from '@gradify/shared';
import { describe, expect, it } from 'vitest';
import {
  at,
  LOBBY,
  NOW,
  OPEN,
  PAST_LIVE,
  PAST_SCHEDULED,
  RUNNING,
  sessionWith,
  UPCOMING,
} from './sessionFixtures';
import {
  bannerLine,
  codeOf,
  ctaOf,
  groupSessions,
  joinUrlOf,
  studentsOf,
  whenOf,
} from './sessionDisplay';

describe('whenOf', () => {
  it.each<[string, SessionListItem, string]>([
    ['a lobby', LOBBY, 'Not started yet'],
    ['a running session', RUNNING, 'Today, started 14:00'],
    [
      'a paused session',
      { ...RUNNING, state: 'paused', pausedAt: at(12, 9, 14, 20) },
      'Today, started 14:00',
    ],
    [
      'a session started yesterday',
      { ...RUNNING, startedAt: at(12, 8, 23, 50) },
      'Tue 8 Dec, started 23:50',
    ],
    ['an open window', OPEN, 'Open until 18:00'],
    [
      'a window open until another day',
      { ...OPEN, closesAt: at(12, 11, 18) },
      'Open until Fri 11 Dec, 18:00',
    ],
    ['an upcoming window', UPCOMING, 'Fri 11 Dec, 09:00 to 11:00'],
    [
      'a window over two days',
      { ...UPCOMING, closesAt: at(12, 12, 11) },
      'Fri 11 Dec, 09:00 to Sat 12 Dec, 11:00',
    ],
    ['a past live session', PAST_LIVE, '2 Dec, 14:00'],
    ['a past window', PAST_SCHEDULED, '28 Nov, 09:00 to 18:00'],
    [
      'a past window over two days',
      { ...PAST_SCHEDULED, closesAt: at(11, 29, 18) },
      '28 Nov, 09:00 to 29 Nov, 18:00',
    ],
    [
      'a live session ended before it started',
      { ...PAST_LIVE, startedAt: null, endsAt: null },
      '2 Dec, not started',
    ],
  ])('writes %s', (_, item, expected) => {
    expect(whenOf(item, NOW)).toBe(expected);
  });
});

describe('studentsOf', () => {
  it('counts who joined a live session, the seats of an upcoming one and who submitted', () => {
    expect(studentsOf(RUNNING)).toBe('38 joined');
    expect(studentsOf(OPEN)).toBe('12 joined');
    expect(studentsOf(UPCOMING)).toBe('Up to 150');
    expect(studentsOf(PAST_LIVE)).toBe('41 submitted');
    expect(studentsOf(sessionWith({ state: 'ended', submittedCount: 1_200 }))).toBe(
      '1,200 submitted',
    );
  });
});

describe('codeOf', () => {
  it('shows the code until the session ends', () => {
    expect(codeOf(RUNNING)).toBe('482 913');
    expect(codeOf(UPCOMING)).toBe('615 204');
    expect(codeOf(PAST_LIVE)).toBe('—');
    expect(codeOf({ ...RUNNING, state: 'ended' })).toBe('—');
  });
});

describe('ctaOf', () => {
  it('opens the live view, or the results once ended', () => {
    expect(ctaOf(RUNNING)).toEqual({
      label: 'Open live view',
      href: `/sessions/${RUNNING.id}/live`,
    });
    expect(ctaOf(UPCOMING)).toEqual({
      label: 'Open live view',
      href: `/sessions/${UPCOMING.id}/live`,
    });
    expect(ctaOf(PAST_LIVE)).toEqual({
      label: 'View results',
      href: `/sessions/${PAST_LIVE.id}/results`,
    });
  });
});

describe('joinUrlOf', () => {
  it('is the short join link', () => {
    expect(joinUrlOf('482913')).toBe('http://localhost:3000/j/482913');
  });
});

describe('groupSessions', () => {
  it('puts each session under its tab, in the order each tab reads best', () => {
    const later = { ...UPCOMING, id: 'later', opensAt: at(12, 15, 10), closesAt: at(12, 15, 18) };
    const groups = groupSessions([
      PAST_SCHEDULED,
      later,
      RUNNING,
      UPCOMING,
      PAST_LIVE,
      LOBBY,
      OPEN,
    ]);

    // Live now: the newest first. Upcoming: the soonest first. Past: the latest ended first.
    expect(groups.live.map(({ id }) => id)).toEqual([LOBBY.id, RUNNING.id, OPEN.id]);
    expect(groups.upcoming.map(({ id }) => id)).toEqual([UPCOMING.id, 'later']);
    expect(groups.past.map(({ id }) => id)).toEqual([PAST_LIVE.id, PAST_SCHEDULED.id]);
  });
});

describe('bannerLine', () => {
  it('writes the sessions banner line', () => {
    expect(bannerLine(RUNNING, 'sessions', NOW)).toBe(
      'Code 482 913 · 38 joined · 21 submitted · started 14:00',
    );
    expect(bannerLine(LOBBY, 'sessions', NOW)).toBe('Code 120 034 · 4 joined · 0 submitted');
    expect(bannerLine(OPEN, 'sessions', NOW)).toBe(
      'Code 903 377 · 12 joined · 5 submitted · open until 18:00',
    );
  });

  it('writes the dashboard banner line', () => {
    expect(bannerLine(RUNNING, 'dashboard', NOW)).toBe(
      'Join code 482 913 · 38 joined · 21 submitted',
    );
    expect(bannerLine(OPEN, 'dashboard', NOW)).toBe('Join code 903 377 · 12 joined · 5 submitted');
  });
});
