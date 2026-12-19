// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getSubmitKey,
  markDropped,
  readResult,
  saveResult,
  SUBMIT_KEY,
  wasDropped,
} from './storage';

const ATTEMPT_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000d1';
const SESSION_ID = '0193b3c4-5d6e-7f80-8a9b-0000000000a1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULT = {
  attemptId: ATTEMPT_ID,
  reason: 'student',
  score: 12,
  maxScore: 15,
  percent: 80,
} as const;

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('exam storage', () => {
  it('makes the submit key once and keeps it for the attempt', () => {
    const first = getSubmitKey(ATTEMPT_ID);
    expect(first).toMatch(UUID);
    expect(getSubmitKey(ATTEMPT_ID)).toBe(first);
    expect(JSON.parse(sessionStorage.getItem(SUBMIT_KEY(ATTEMPT_ID))!)).toBe(first);
    expect(getSubmitKey('0193b3c4-5d6e-7f80-8a9b-0000000000d2')).not.toBe(first);
  });

  it('keeps the same submit key in memory when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const id = '0193b3c4-5d6e-7f80-8a9b-0000000000d9';
    expect(getSubmitKey(id)).toBe(getSubmitKey(id));
  });

  it('caches the result by session and ignores anything not in its shape', () => {
    expect(readResult(SESSION_ID)).toBeNull();
    saveResult(SESSION_ID, RESULT);
    expect(readResult(SESSION_ID)).toEqual(RESULT);
    sessionStorage.setItem(`gr_rs_${SESSION_ID}`, JSON.stringify({ ...RESULT, answers: [] }));
    expect(readResult(SESSION_ID)).toBeNull();
  });

  it('remembers answers dropped after the deadline', () => {
    expect(wasDropped(ATTEMPT_ID)).toBe(false);
    markDropped(ATTEMPT_ID);
    expect(wasDropped(ATTEMPT_ID)).toBe(true);
  });
});
