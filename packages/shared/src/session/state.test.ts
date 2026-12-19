import { describe, expect, it } from 'vitest';
import type { SessionState } from '../types/realtime';
import { effectiveState } from './state';

const T = Date.UTC(2026, 11, 16, 9);
const HOUR = 3_600_000;

const session = (
  state: SessionState,
  times: { opensAt?: number; closesAt?: number; endsAt?: number } = {},
) => ({
  state,
  opensAt: null,
  closesAt: null,
  endsAt: null,
  ...times,
});

describe('effectiveState, live', () => {
  it('waits in the lobby until the teacher starts', () => {
    expect(effectiveState(session('lobby'), T + 1_000 * HOUR)).toBe('lobby');
  });

  it.each([
    [-1, 'running'],
    [0, 'ended'],
    [1, 'ended'],
  ])('%i ms from the end, a running session is %s', (offset, expected) => {
    expect(effectiveState(session('running', { endsAt: T }), T + offset)).toBe(expected);
  });

  it('stays paused past the old end time, because the clock has stopped', () => {
    expect(effectiveState(session('paused', { endsAt: T }), T + HOUR)).toBe('paused');
  });

  it('keeps running when no end time is set', () => {
    expect(effectiveState(session('running'), T)).toBe('running');
  });
});

describe('effectiveState, scheduled', () => {
  const opening = { opensAt: T, closesAt: T + HOUR };

  it.each([
    ['before it opens', T - 1, 'scheduled'],
    ['at the opening time', T, 'open'],
    ['just before it closes', T + HOUR - 1, 'open'],
    ['at the closing time', T + HOUR, 'ended'],
  ])('%s', (_label, now, expected) => {
    expect(effectiveState(session('scheduled', opening), now)).toBe(expected);
  });

  it('ends an open session at the closing time', () => {
    expect(effectiveState(session('open', opening), T + HOUR - 1)).toBe('open');
    expect(effectiveState(session('open', opening), T + HOUR)).toBe('ended');
  });

  it('never goes back from open to scheduled', () => {
    expect(effectiveState(session('open', opening), T - 1)).toBe('open');
  });

  it('stays scheduled without an opening time', () => {
    expect(effectiveState(session('scheduled'), T)).toBe('scheduled');
  });
});

it('never leaves ended', () => {
  const ended = session('ended', { opensAt: T, closesAt: T + HOUR, endsAt: T + HOUR });
  for (const now of [T - 1, T, T + HOUR, T + 2 * HOUR]) {
    expect(effectiveState(ended, now)).toBe('ended');
  }
});
