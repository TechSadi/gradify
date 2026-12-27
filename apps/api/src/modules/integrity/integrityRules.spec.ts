import {
  CLIENT_INTEGRITY_EVENT_TYPES,
  INTEGRITY_MERGE_MS,
  PARTICIPANT_FLAG_TYPES,
} from '@gradify/shared';
import {
  countsAsViolation,
  longerDuration,
  reachedLimit,
  recordsType,
  sameEvent,
} from './integrityRules';

describe('sameEvent', () => {
  const AT = 1_765_000_000_000;
  const stored = [
    { id: 'a', clientAt: AT },
    { id: 'b', clientAt: AT + INTEGRITY_MERGE_MS },
  ];

  it('finds the event a resend or a return belongs to', () => {
    expect(sameEvent(stored, AT)?.id).toBe('a');
    expect(sameEvent(stored, AT + INTEGRITY_MERGE_MS)?.id).toBe('b');
  });

  it('merges client times closer than 1 s, before or after', () => {
    expect(sameEvent([{ id: 'a', clientAt: AT }], AT + INTEGRITY_MERGE_MS - 1)?.id).toBe('a');
    expect(sameEvent([{ id: 'a', clientAt: AT }], AT - INTEGRITY_MERGE_MS + 1)?.id).toBe('a');
  });

  it('takes the closest of two', () => {
    expect(sameEvent(stored, AT + INTEGRITY_MERGE_MS - 100)?.id).toBe('b');
  });

  it('is another event from 1 s apart', () => {
    expect(sameEvent([{ id: 'a', clientAt: AT }], AT + INTEGRITY_MERGE_MS)).toBeUndefined();
    expect(sameEvent([], AT)).toBeUndefined();
  });
});

describe('longerDuration', () => {
  it('fills in a missing duration and keeps the larger one', () => {
    expect(longerDuration(null, 900)).toBe(900);
    expect(longerDuration(900, 4_000)).toBe(4_000);
    expect(longerDuration(null, 0)).toBe(0);
  });

  it('changes nothing for a resend without news', () => {
    expect(longerDuration(4_000, 900)).toBeNull();
    expect(longerDuration(900, 900)).toBeNull();
    expect(longerDuration(900, undefined)).toBeNull();
    expect(longerDuration(null, undefined)).toBeNull();
  });
});

describe('levels', () => {
  it('counts leaving the exam, not blocked actions', () => {
    expect(CLIENT_INTEGRITY_EVENT_TYPES.filter(countsAsViolation)).toEqual([
      'tab_hidden',
      'window_blur',
      'fullscreen_exit',
    ]);
  });

  it('never counts another device, though the teacher sees it as a flag', () => {
    expect(PARTICIPANT_FLAG_TYPES).toContain('multiple_devices');
    expect(PARTICIPANT_FLAG_TYPES.filter(countsAsViolation)).toEqual([
      'tab_hidden',
      'window_blur',
      'fullscreen_exit',
    ]);
  });

  it('records nothing with Off, and full screen only in Strict', () => {
    const recorded = (level: 'off' | 'standard' | 'strict') =>
      CLIENT_INTEGRITY_EVENT_TYPES.filter((type) => recordsType(level, type));

    expect(recorded('off')).toEqual([]);
    expect(recorded('standard')).toEqual([
      'tab_hidden',
      'window_blur',
      'copy_blocked',
      'paste_blocked',
      'context_menu_blocked',
    ]);
    expect(recorded('strict')).toEqual([...CLIENT_INTEGRITY_EVENT_TYPES]);
  });

  it('submits in Strict from the Nth violation, never when empty or in Standard', () => {
    const strict = { monitoring: 'strict', strictAutoSubmitAfter: 3 } as const;
    expect([2, 3, 4].map((count) => reachedLimit(strict, count))).toEqual([false, true, true]);
    expect(reachedLimit({ ...strict, strictAutoSubmitAfter: null }, 50)).toBe(false);
    expect(reachedLimit({ ...strict, monitoring: 'standard' }, 50)).toBe(false);
  });
});
