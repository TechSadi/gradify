import { rosterStatus } from './rosterStatus';

describe('rosterStatus', () => {
  it.each([
    [null, true, 'waiting'],
    [null, false, 'disconnected'],
    ['not_started', true, 'waiting'],
    ['not_started', false, 'disconnected'],
    ['voided', true, 'waiting'],
    ['in_progress', true, 'answering'],
    ['in_progress', false, 'disconnected'],
    ['submitted', true, 'submitted'],
    ['submitted', false, 'submitted'],
  ] as const)('attempt %s, connected %s → %s', (attempt, connected, expected) => {
    expect(rosterStatus(attempt, connected)).toBe(expected);
  });
});
