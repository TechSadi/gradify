import { describe, expect, it } from 'vitest';
import { formatFlagWhen, formatLongDuration, howItEnded, initialsOf } from './format';
import { localIso } from './submissionsFixtures';

describe('formatLongDuration', () => {
  it('writes minutes and two-digit seconds, as the mockup does', () => {
    expect(formatLongDuration(688)).toBe('11 min 28 s');
    expect(formatLongDuration(725)).toBe('12 min 05 s');
    expect(formatLongDuration(900)).toBe('15 min 00 s');
    expect(formatLongDuration(72)).toBe('1 min 12 s');
  });

  it('writes seconds alone under a minute', () => {
    expect(formatLongDuration(9)).toBe('9 s');
    expect(formatLongDuration(0)).toBe('0 s');
  });

  it('rounds to the second and keeps minutes past an hour', () => {
    expect(formatLongDuration(41.6)).toBe('42 s');
    expect(formatLongDuration(4_500)).toBe('75 min 00 s');
  });
});

describe('formatFlagWhen', () => {
  it('writes the time and how long it lasted', () => {
    expect(formatFlagWhen(localIso(14, 5), 9_000)).toBe('14:05 · 9 s');
    expect(formatFlagWhen(localIso(14, 8), 72_000)).toBe('14:08 · 1 min 12 s');
  });

  it('writes only the time when the duration is unknown', () => {
    expect(formatFlagWhen(localIso(14, 9), null)).toBe('14:09');
  });
});

describe('howItEnded', () => {
  it('uses the mockup’s wording, and ours for the endings it doesn’t show', () => {
    expect(howItEnded('student')).toBe('Submitted');
    expect(howItEnded('time_up')).toBe('Time ran out (auto-submitted)');
    expect(howItEnded('teacher_ended')).toBe('Ended by teacher');
    expect(howItEnded('window_closed')).toBe('Window closed (auto-submitted)');
    expect(howItEnded('violations')).toBe('Too many monitoring events (auto-submitted)');
  });

  it('is a dash before the attempt ends', () => {
    expect(howItEnded(null)).toBe('—');
  });
});

describe('initialsOf', () => {
  it('takes the first letter of every word', () => {
    expect(initialsOf('Aminata Diallo')).toBe('AD');
    expect(initialsOf('  awa   ba ')).toBe('AB');
    expect(initialsOf('Fatou')).toBe('F');
  });

  it('stops at three letters, so they fit the avatar', () => {
    expect(initialsOf('Jean Pierre Marie Dupont')).toBe('JPM');
  });
});
