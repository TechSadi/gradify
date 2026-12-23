import { importDraftViewSchema, importJobViewSchema } from '@gradify/shared';
import {
  type ImportDraftRow,
  type ImportJobRow,
  toImportDraftView,
  toImportJobView,
} from './imports.serializer';

const row: ImportJobRow = {
  id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  examId: '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e',
  fileName: 'Biology midterm.pdf',
  fileSize: 1_234,
  mime: 'application/pdf',
  status: 'queued',
  stage: null,
  progress: 0,
  error: null,
  createdAt: new Date('2026-12-22T10:00:00Z'),
  pageCount: null,
  pageSizes: null,
  scannedPages: [],
  skippedPages: [],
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
      kind: 'pdf',
      pageSizes: null,
      skippedPages: [],
      approvedCount: 0,
      canReview: false,
    });
  });

  it('adds the page count, whether pages were scanned and the draft counts', () => {
    const view = toImportJobView(
      { ...row, status: 'review', progress: 100, pageCount: 4, scannedPages: [2, 3] },
      { draftCount: 12, needsAttention: 3, approvedCount: 0 },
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

  it('adds the kind, page sizes, skipped pages and approved count', () => {
    const view = toImportJobView(
      {
        ...row,
        status: 'review',
        pageCount: 2,
        pageSizes: [
          [612, 792],
          [595.28, 841.89],
        ],
        scannedPages: [2],
        skippedPages: [2],
      },
      { draftCount: 3, needsAttention: 1, approvedCount: 2 },
    );

    expect(importJobViewSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      kind: 'pdf',
      pageSizes: [
        [612, 792],
        [595.28, 841.89],
      ],
      skippedPages: [2],
      approvedCount: 2,
      canReview: true,
    });
    const docx = toImportJobView({
      ...row,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pageSizes: [[612, 792]],
    });
    expect(docx).toMatchObject({ kind: 'docx', pageSizes: null });
    expect(toImportJobView({ ...row, pageSizes: { broken: true } }).pageSizes).toBeNull();
  });

  it('can be reviewed in review, or failed with drafts kept', () => {
    const counts = (draftCount: number) => ({ draftCount, needsAttention: 0, approvedCount: 0 });

    expect(toImportJobView({ ...row, status: 'review' }).canReview).toBe(true);
    expect(toImportJobView({ ...row, status: 'failed' }, counts(2)).canReview).toBe(true);
    expect(toImportJobView({ ...row, status: 'failed' }, counts(0)).canReview).toBe(false);
    for (const status of ['queued', 'processing', 'done'] as const) {
      expect(toImportJobView({ ...row, status }, counts(2)).canReview).toBe(false);
    }
  });
});

describe('toImportDraftView', () => {
  const draft: ImportDraftRow = {
    id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60',
    position: 2,
    page: 1,
    bbox: [56, 100, 539, 140],
    rawText: '2. Water is wet.',
    proposedType: 'true_false',
    stem: 'Water is wet.',
    options: [true, false],
    proposedCorrect: null,
    points: 1,
    explanation: null,
    matchRules: null,
    confidence: 0.7,
    flags: ['no_answer', 'something_new'],
    status: 'pending',
    questionId: null,
  };

  it('maps the worker’s columns to the builder’s fields', () => {
    const view = toImportDraftView(draft);

    expect(importDraftViewSchema.parse(view)).toEqual(view);
    expect(view).toEqual({
      id: draft.id,
      position: 2,
      page: 1,
      bbox: [56, 100, 539, 140],
      rawText: '2. Water is wet.',
      type: 'true_false',
      stem: 'Water is wet.',
      options: [true, false],
      correct: null,
      points: 1,
      explanation: null,
      matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
      confidence: 0.7,
      flags: ['no_answer'],
      status: 'pending',
      questionId: null,
    });
  });

  it('never shows a removed draft', () => {
    expect(() => toImportDraftView({ ...draft, status: 'removed' })).toThrow();
  });
});
