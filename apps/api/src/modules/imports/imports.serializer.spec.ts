import { importJobViewSchema } from '@gradify/shared';
import { type ImportJobRow, toImportJobView } from './imports.serializer';

const row: ImportJobRow = {
  id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  examId: '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e',
  fileName: 'Biology midterm.pdf',
  fileSize: 1_234,
  status: 'queued',
  stage: null,
  progress: 0,
  error: null,
  createdAt: new Date('2026-12-22T10:00:00Z'),
  pageCount: null,
  scannedPages: [],
  retriedAt: null,
};

describe('toImportJobView', () => {
  it('builds the shared view, without the file key', () => {
    const view = toImportJobView(row);

    expect(importJobViewSchema.parse(view)).toEqual(view);
    expect(view).toEqual({
      id: row.id,
      examId: row.examId,
      fileName: row.fileName,
      fileSize: 1_234,
      status: 'queued',
      stage: null,
      progress: 0,
      errorCode: null,
      createdAt: '2026-12-22T10:00:00.000Z',
      pageCount: null,
      scanned: false,
      draftCount: 0,
      needsAttention: 0,
      canRetry: false,
    });
  });

  it('adds the page count, whether pages were scanned and the draft counts', () => {
    const view = toImportJobView(
      { ...row, status: 'review', progress: 100, pageCount: 4, scannedPages: [2, 3] },
      { draftCount: 12, needsAttention: 3 },
    );

    expect(importJobViewSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({ pageCount: 4, scanned: true, draftCount: 12, needsAttention: 3 });
    expect(toImportJobView({ ...row, pageCount: 4 }).scanned).toBe(false);
  });

  it('lets a failed job be retried once', () => {
    expect(toImportJobView({ ...row, status: 'failed', error: 'IMPORT_FAILED' }).canRetry).toBe(
      true,
    );
    expect(
      toImportJobView({
        ...row,
        status: 'failed',
        error: 'IMPORT_FAILED',
        retriedAt: new Date('2026-12-22T10:05:00Z'),
      }).canRetry,
    ).toBe(false);
    for (const status of ['queued', 'processing', 'review', 'done'] as const) {
      expect(toImportJobView({ ...row, status }).canRetry).toBe(false);
    }
  });

  it('turns a stored error into a code the client knows', () => {
    expect(
      toImportJobView({ ...row, status: 'failed', error: 'IMPORT_FILE_INVALID' }).errorCode,
    ).toBe('IMPORT_FILE_INVALID');
    expect(
      toImportJobView({ ...row, status: 'failed', error: 'Tesseract crashed' }).errorCode,
    ).toBe('IMPORT_FAILED');
    expect(toImportJobView({ ...row, status: 'failed' }).errorCode).toBe('IMPORT_FAILED');
  });
});
