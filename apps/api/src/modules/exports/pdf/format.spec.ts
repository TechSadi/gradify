import {
  binRange,
  formatDateTime,
  formatDiscrimination,
  formatDuration,
  formatPercent,
  formatScore,
  formatWrongAnswer,
} from './format';

describe('report formatting (same as the Results page)', () => {
  it('writes durations as minutes and seconds', () => {
    expect(formatDuration(789)).toBe('13:09');
    expect(formatDuration(4500)).toBe('75:00');
    expect(formatDuration(null)).toBe('—');
  });

  it('writes percentages, scores and discrimination', () => {
    expect(formatPercent(71)).toBe('71%');
    expect(formatPercent(null)).toBe('—');
    expect(formatScore(9.5, 15)).toBe('9.5 / 15');
    expect(formatScore(null, 15)).toBe('—');
    expect(formatDiscrimination(-0.094)).toBe('−0.09');
    expect(formatDiscrimination(0.6)).toBe('0.60');
    expect(formatDiscrimination(null)).toBe('—');
  });

  it('quotes a typed wrong answer only', () => {
    expect(formatWrongAnswer('fill_blank', 'n/2')).toBe('"n/2"');
    expect(formatWrongAnswer('mcq', 'O(n)')).toBe('O(n)');
    expect(formatWrongAnswer('true_false', null)).toBe('—');
  });

  it('names the ten bins', () => {
    expect(binRange(0)).toBe('0–9');
    expect(binRange(6)).toBe('60–69');
    expect(binRange(9)).toBe('90–100');
  });

  it('writes a date and time in the given zone', () => {
    const date = new Date('2026-12-20T20:05:00Z');
    expect(formatDateTime(date, 'UTC')).toBe('20 Dec 2026, 20:05');
    expect(formatDateTime(date, 'Asia/Kolkata')).toBe('21 Dec 2026, 01:35');
    expect(formatDateTime(date, 'America/New_York')).toBe('20 Dec 2026, 15:05');
  });
});
