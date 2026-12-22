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
    });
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
