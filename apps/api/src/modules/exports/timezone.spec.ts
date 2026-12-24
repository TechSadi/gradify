import { toWallClock } from './timezone';

describe('toWallClock', () => {
  it('keeps UTC as it is', () => {
    const date = new Date('2026-12-20T10:05:09Z');
    expect(toWallClock(date, 'UTC').toISOString()).toBe('2026-12-20T10:05:09.000Z');
  });

  it('gives the wall-clock time of the zone in the UTC fields, across daylight saving', () => {
    // New York: UTC-5 in winter, UTC-4 in summer.
    expect(toWallClock(new Date('2026-12-20T15:30:00Z'), 'America/New_York').toISOString()).toBe(
      '2026-12-20T10:30:00.000Z',
    );
    expect(toWallClock(new Date('2026-07-01T15:30:00Z'), 'America/New_York').toISOString()).toBe(
      '2026-07-01T11:30:00.000Z',
    );
  });

  it('crosses midnight and handles half-hour zones', () => {
    expect(toWallClock(new Date('2026-12-20T23:00:00Z'), 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-21T04:30:00.000Z',
    );
    expect(toWallClock(new Date('2026-12-21T00:15:00Z'), 'Africa/Banjul').toISOString()).toBe(
      '2026-12-21T00:15:00.000Z',
    );
  });
});
