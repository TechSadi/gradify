import { contentDisposition, exportFilename } from './filename';

const DAY = new Date('2026-12-20T23:30:00Z');

describe('exportFilename', () => {
  it('makes an ASCII name from the title and the date in the zone', () => {
    expect(exportFilename('Data Structures — Quiz 3', DAY, 'UTC', 'xlsx')).toEqual({
      ascii: 'Data-Structures-Quiz-3-2026-12-20-results.xlsx',
      unicode: 'Data Structures — Quiz 3-2026-12-20-results.xlsx',
    });
    // Already the next day in Kolkata.
    expect(exportFilename('Quiz', DAY, 'Asia/Kolkata', 'xlsx').ascii).toBe(
      'Quiz-2026-12-21-results.xlsx',
    );
  });

  it('drops accents, emoji and path characters', () => {
    expect(exportFilename('Économie 📈 a/b\\c:d', DAY, 'UTC', 'xlsx').ascii).toBe(
      'Economie-a-b-c-d-2026-12-20-results.xlsx',
    );
    expect(exportFilename('../../etc/passwd', DAY, 'UTC', 'xlsx').ascii).toBe(
      'etc-passwd-2026-12-20-results.xlsx',
    );
    expect(exportFilename('a/b\\c:d*e?"f<g>h|i\u0007', DAY, 'UTC', 'xlsx').unicode).toBe(
      'abcdefghi-2026-12-20-results.xlsx',
    );
  });

  it('falls back to "exam" when nothing is left', () => {
    expect(exportFilename('', DAY, 'UTC', 'xlsx').ascii).toBe('exam-2026-12-20-results.xlsx');
    expect(exportFilename('📈 — ✓', DAY, 'UTC', 'xlsx').ascii).toBe('exam-2026-12-20-results.xlsx');
    expect(exportFilename('   ', DAY, 'UTC', 'xlsx').unicode).toBe('exam-2026-12-20-results.xlsx');
  });

  it('caps the title at 80 characters', () => {
    const { ascii, unicode } = exportFilename('x'.repeat(300), DAY, 'UTC', 'xlsx');
    expect(ascii).toBe(`${'x'.repeat(80)}-2026-12-20-results.xlsx`);
    expect(unicode).toBe(`${'x'.repeat(80)}-2026-12-20-results.xlsx`);
  });
});

describe('contentDisposition', () => {
  it('sends an ASCII filename and the UTF-8 one, percent-encoded', () => {
    const { ascii, unicode } = exportFilename('Data Structures — Quiz 3', DAY, 'UTC', 'xlsx');
    expect(contentDisposition(ascii, unicode)).toBe(
      'attachment; filename="Data-Structures-Quiz-3-2026-12-20-results.xlsx"; ' +
        "filename*=UTF-8''Data%20Structures%20%E2%80%94%20Quiz%203-2026-12-20-results.xlsx",
    );
  });

  it('encodes the characters encodeURIComponent leaves', () => {
    expect(contentDisposition('a.xlsx', "it's (1)*.xlsx")).toBe(
      'attachment; filename="a.xlsx"; filename*=UTF-8\'\'it%27s%20%281%29.xlsx',
    );
  });
});
