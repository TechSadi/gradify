import { describe, expect, it } from 'vitest';
import type { SessionState } from '../types/realtime';
import { nextBoundary, SESSION_TABS, sessionTabOf } from './tabs';

const NOW = Date.parse('2026-12-12T10:00:00.000Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const none = { opensAt: null, closesAt: null, endsAt: null };

describe('SESSION_TABS', () => {
  it('lists the three tabs in order', () => {
    expect(SESSION_TABS).toEqual(['live', 'upcoming', 'past']);
  });
});

describe('sessionTabOf', () => {
  it.each<[SessionState, string]>([
    ['lobby', 'live'],
    ['running', 'live'],
    ['paused', 'live'],
    ['open', 'live'],
    ['scheduled', 'upcoming'],
    ['ended', 'past'],
  ])('puts %s under %s', (state, tab) => {
    expect(sessionTabOf(state)).toBe(tab);
  });
});

describe('nextBoundary', () => {
  it('is the opening of an upcoming window', () => {
    const item = { state: 'scheduled', opensAt: at(5), closesAt: at(60), endsAt: null } as const;
    expect(nextBoundary(item, NOW)).toBe(NOW + 5 * 60_000);
  });

  it('is the closing of an open window', () => {
    const item = { state: 'open', opensAt: at(-5), closesAt: at(60), endsAt: null } as const;
    expect(nextBoundary(item, NOW)).toBe(NOW + 60 * 60_000);
  });

  it('is the end of a running live session', () => {
    expect(nextBoundary({ state: 'running', ...none, endsAt: at(30) }, NOW)).toBe(
      NOW + 30 * 60_000,
    );
  });

  it('is null when the time has already passed', () => {
    expect(nextBoundary({ state: 'running', ...none, endsAt: at(-1) }, NOW)).toBeNull();
    expect(nextBoundary({ state: 'running', ...none, endsAt: at(0) }, NOW)).toBeNull();
  });

  it('is null in the lobby, while paused and once ended', () => {
    expect(nextBoundary({ state: 'lobby', ...none }, NOW)).toBeNull();
    expect(nextBoundary({ state: 'paused', ...none, endsAt: at(10) }, NOW)).toBeNull();
    const ended = { state: 'ended', opensAt: at(-60), closesAt: at(10), endsAt: null } as const;
    expect(nextBoundary(ended, NOW)).toBeNull();
  });

  it('takes epoch milliseconds too, as the live view gets them', () => {
    const opensAt = NOW + 60_000;
    const closesAt = NOW + 120_000;
    const item = { state: 'scheduled', opensAt, closesAt, endsAt: null } as const;
    expect(nextBoundary(item, NOW)).toBe(opensAt);
    expect(nextBoundary({ ...item, state: 'open' }, opensAt)).toBe(closesAt);
    expect(nextBoundary({ ...item, state: 'open' }, closesAt)).toBeNull();
  });

  it('picks the earliest time still ahead', () => {
    const item = { state: 'scheduled', opensAt: at(-1), closesAt: at(20), endsAt: null } as const;
    expect(nextBoundary(item, NOW)).toBe(NOW + 20 * 60_000);
  });
});
