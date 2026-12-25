import { escapeCell } from './escapeCell';

describe('escapeCell', () => {
  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tcmd', '\rcmd', '=HYPERLINK("http://x","y")'])(
    'prefixes %j with an apostrophe',
    (value) => {
      expect(escapeCell(value)).toBe(`'${value}`);
    },
  );

  it('leaves other text alone', () => {
    expect(escapeCell('Awa Ndiaye')).toBe('Awa Ndiaye');
    expect(escapeCell('a=b')).toBe('a=b');
    expect(escapeCell(' =1')).toBe(' =1');
    expect(escapeCell('')).toBe('');
    expect(escapeCell("'quoted")).toBe("'quoted");
  });

  it('leaves numbers, dates and blanks alone', () => {
    const date = new Date('2026-12-20T10:00:00Z');
    expect(escapeCell(-0.25)).toBe(-0.25);
    expect(escapeCell(0)).toBe(0);
    expect(escapeCell(date)).toBe(date);
    expect(escapeCell(null)).toBeNull();
    expect(escapeCell(undefined)).toBeUndefined();
  });
});
