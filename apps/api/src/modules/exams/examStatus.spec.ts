import { pickSession, type SessionForStatus, statusOf } from './examStatus';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000);

const session = (changes: Partial<SessionForStatus>): SessionForStatus => ({
  state: 'lobby',
  opensAt: null,
  closesAt: null,
  endsAt: null,
  createdAt: at(-120),
  ...changes,
});
const scheduled = (opens: number, closes: number, changes: Partial<SessionForStatus> = {}) =>
  session({ state: 'scheduled', opensAt: at(opens), closesAt: at(closes), ...changes });

const status = (sessions: SessionForStatus[], published = true) =>
  statusOf(pickSession(sessions, NOW)?.state, published);

describe('exam status', () => {
  it('is draft until the exam is published', () => {
    expect(status([], false)).toBe('draft');
  });

  it('is closed for a published exam whose old sessions were cleaned up', () => {
    expect(status([])).toBe('closed');
  });

  it.each([
    ['a lobby', session({}), 'live'],
    ['a running session', session({ state: 'running', endsAt: at(5) }), 'live'],
    ['a paused session, even past its end', session({ state: 'paused', endsAt: at(-5) }), 'live'],
    ['a running session past its end', session({ state: 'running', endsAt: at(0) }), 'closed'],
    ['a window that opens later', scheduled(1, 60), 'scheduled'],
    ['a window that opens now', scheduled(0, 60), 'live'],
    ['a window that closes now', scheduled(-60, 0), 'closed'],
    ['a window the teacher ended early', scheduled(-60, 60, { state: 'ended' }), 'closed'],
  ])('follows the clock for %s', (_label, only, expected) => {
    expect(status([only])).toBe(expected);
  });

  it('prefers live, then scheduled, then closed', () => {
    const ended = session({ state: 'ended', createdAt: at(-1) });
    const later = scheduled(60, 120);

    expect(status([ended, later, session({})])).toBe('live');
    expect(status([ended, later])).toBe('scheduled');
    expect(status([ended])).toBe('closed');
  });
});

describe('pickSession', () => {
  it('has nothing to pick without sessions', () => {
    expect(pickSession([], NOW)).toBeNull();
  });

  it('picks the next window to open', () => {
    const next = scheduled(30, 60, { createdAt: at(-90) });
    const picked = pickSession([scheduled(300, 360), next, scheduled(600, 660)], NOW);

    expect(picked?.session).toBe(next);
  });

  it('picks the newest of several ended or live sessions', () => {
    const newest = session({ state: 'ended', createdAt: at(-10) });
    const older = session({ state: 'ended', createdAt: at(-20) });
    expect(pickSession([older, newest], NOW)).toEqual({ session: newest, state: 'ended' });

    const live = session({ createdAt: at(-5) });
    expect(pickSession([session({}), live], NOW)?.session).toBe(live);
  });

  it('gives the state the session is really in', () => {
    expect(pickSession([scheduled(-1, 60)], NOW)?.state).toBe('open');
  });
});
