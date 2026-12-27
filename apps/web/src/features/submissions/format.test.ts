import type { TimelineEvent } from '@gradify/shared';
import { describe, expect, it } from 'vitest';
import {
  formatEntryWhen,
  formatFlagWhen,
  formatLongDuration,
  groupTimeline,
  howItEnded,
  initialsOf,
} from './format';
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

describe('groupTimeline', () => {
  const event = (
    type: TimelineEvent['type'],
    minute: number,
    durationMs: number | null = null,
  ): TimelineEvent => ({ type, at: localIso(14, minute), durationMs });
  const summary = (events: TimelineEvent[]) =>
    groupTimeline(events).map((entry) => [entry.type, entry.count, formatEntryWhen(entry)]);

  it('is empty without events', () => {
    expect(groupTimeline([])).toEqual([]);
  });

  it('groups the same blocked action in a row, with its first and last time', () => {
    expect(
      summary([
        event('paste_blocked', 5),
        event('paste_blocked', 6),
        event('paste_blocked', 6),
        event('paste_blocked', 8),
      ]),
    ).toEqual([['paste_blocked', 4, '14:05–14:08']]);
  });

  it('writes one time when the first and last are in the same minute', () => {
    expect(summary([event('copy_blocked', 5), event('copy_blocked', 5)])).toEqual([
      ['copy_blocked', 2, '14:05'],
    ]);
  });

  it('starts a new entry when something else happened in between', () => {
    expect(
      summary([
        event('paste_blocked', 5),
        event('tab_hidden', 6, 9_000),
        event('paste_blocked', 7),
        event('copy_blocked', 8),
      ]),
    ).toEqual([
      ['paste_blocked', 1, '14:05'],
      ['tab_hidden', 1, '14:06 · 9 s'],
      ['paste_blocked', 1, '14:07'],
      ['copy_blocked', 1, '14:08'],
    ]);
  });

  it('never groups flags: each keeps its own time and duration', () => {
    expect(
      summary([
        event('tab_hidden', 5, 9_000),
        event('tab_hidden', 6, 4_000),
        event('multiple_devices', 7),
        event('multiple_devices', 7),
      ]),
    ).toEqual([
      ['tab_hidden', 1, '14:05 · 9 s'],
      ['tab_hidden', 1, '14:06 · 4 s'],
      ['multiple_devices', 1, '14:07'],
      ['multiple_devices', 1, '14:07'],
    ]);
  });

  it('gives every entry its own key, also with the same type and time', () => {
    const keys = groupTimeline([event('tab_hidden', 5), event('tab_hidden', 5)]).map(
      ({ key }) => key,
    );
    expect(new Set(keys).size).toBe(2);
  });

  it('leaves the events it is given alone', () => {
    const events = [event('paste_blocked', 5), event('paste_blocked', 6)];
    const copy = structuredClone(events);
    groupTimeline(events);
    expect(events).toEqual(copy);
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
