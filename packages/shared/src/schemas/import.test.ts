/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES } from '../constants';
import {
  createImportRequestSchema,
  importDraftSchema,
  importJobViewSchema,
  importUploadUrlRequestSchema,
  importUploadUrlResponseSchema,
  importWorkerLineSchema,
} from './import';

const EXAM_ID = '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e';
const USER_ID = '0192f0c4-0000-7c3a-9d1e-2f4a6b8c0d1e';
const UPLOAD_ID = '6f1c2a4e-8b3d-4e5f-9a7b-1c2d3e4f5a6b';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('importUploadUrlRequestSchema', () => {
  const valid = {
    examId: EXAM_ID,
    fileName: 'Biology midterm.pdf',
    contentType: 'application/pdf',
    size: 1_234_567,
  };

  it('accepts a PDF or a Word file up to 20 MB', () => {
    expect(importUploadUrlRequestSchema.parse(valid)).toEqual(valid);
    const docx = { ...valid, fileName: 'paper.DOCX', contentType: DOCX, size: IMPORT_MAX_BYTES };
    expect(importUploadUrlRequestSchema.parse(docx)).toEqual(docx);
  });

  it('trims the file name', () => {
    expect(importUploadUrlRequestSchema.parse({ ...valid, fileName: '  a.pdf ' }).fileName).toBe(
      'a.pdf',
    );
  });

  it.each([
    ['an empty file', { size: 0 }],
    ['a file over 20 MB', { size: IMPORT_MAX_BYTES + 1 }],
    ['a fractional size', { size: 1.5 }],
    ['another type', { contentType: 'text/plain' }],
    ['a legacy .doc', { contentType: 'application/msword', fileName: 'a.doc' }],
    ['a name whose extension does not match the type', { fileName: 'paper.docx' }],
    ['a name without an extension', { fileName: 'paper' }],
    ['an empty name', { fileName: '   ' }],
    ['a name over 255 characters', { fileName: `${'a'.repeat(252)}.pdf` }],
    ['a name with a control character', { fileName: 'a\u0007b.pdf' }],
    ['a bad exam id', { examId: 'nope' }],
    ['unknown keys', { ownerId: USER_ID }],
  ])('refuses %s', (_name, change) => {
    expect(importUploadUrlRequestSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
});

describe('importUploadUrlResponseSchema', () => {
  it('holds the URL and the headers the browser must send with the PUT', () => {
    const response = {
      key: `imports/${USER_ID}/${UPLOAD_ID}/original.pdf`,
      url: 'https://s3.eu-central-003.backblazeb2.com/gradify-uploads/imports/x?X-Amz-Signature=abc',
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': '1234567' },
      expiresAt: '2026-12-22T10:05:00.000Z',
    };

    expect(importUploadUrlResponseSchema.parse(response)).toEqual(response);
    expect(
      importUploadUrlResponseSchema.safeParse({
        ...response,
        headers: { ...response.headers, 'Content-Length': '-1' },
      }).success,
    ).toBe(false);
  });
});

describe('createImportRequestSchema', () => {
  const valid = {
    examId: EXAM_ID,
    key: `imports/${USER_ID}/${UPLOAD_ID}/original.docx`,
    name: 'Biology midterm.docx',
  };

  it('accepts a key the server could have made', () => {
    expect(createImportRequestSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ['another folder', { key: `avatars/${USER_ID}/${UPLOAD_ID}.webp` }],
    ['a path escape', { key: `imports/${USER_ID}/../x/original.pdf` }],
    ['another file name', { key: `imports/${USER_ID}/${UPLOAD_ID}/evil.pdf` }],
    ['another extension', { key: `imports/${USER_ID}/${UPLOAD_ID}/original.exe` }],
    ['an empty name', { name: '' }],
    ['unknown keys', { fileKey: 'x' }],
  ])('refuses %s', (_name, change) => {
    expect(createImportRequestSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
});

describe('importJobViewSchema', () => {
  const view = {
    id: UPLOAD_ID,
    examId: EXAM_ID,
    fileName: 'Biology midterm.pdf',
    fileSize: 1_234_567,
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
  };

  it('describes a job', () => {
    expect(importJobViewSchema.parse(view)).toEqual(view);
    const failed = {
      ...view,
      status: 'failed',
      stage: 'ocr',
      progress: 40,
      errorCode: 'IMPORT_FAILED',
      canRetry: true,
    };
    expect(importJobViewSchema.parse(failed)).toEqual(failed);
    const review = {
      ...view,
      status: 'review',
      progress: 100,
      pageCount: 4,
      scanned: true,
      draftCount: 12,
      needsAttention: 3,
    };
    expect(importJobViewSchema.parse(review)).toEqual(review);
  });

  it.each([
    ['a missing draft count', { draftCount: undefined }],
    ['a negative draft count', { draftCount: -1 }],
    ['a fractional attention count', { needsAttention: 1.5 }],
    ['a page count of 0', { pageCount: 0 }],
    ['scanned as a string', { scanned: 'yes' }],
    ['a missing canRetry', { canRetry: undefined }],
    ['an unknown error code', { status: 'failed', errorCode: 'IMPORT_NOT_RETRYABLE' }],
  ])('refuses %s', (_name, change) => {
    expect(importJobViewSchema.safeParse({ ...view, ...change }).success).toBe(false);
  });

  it('never carries the storage key', () => {
    expect(importJobViewSchema.safeParse({ ...view, fileKey: 'imports/x' }).success).toBe(false);
  });
});

describe('importDraftSchema', () => {
  const common = {
    position: 1,
    page: 2,
    bbox: [56, 120.5, 539, 180],
    rawText: '1. What is 7 x 8?\nA. 54\nB. 56',
    stem: 'What is 7 x 8?',
    confidence: 0.92,
    flags: [],
  };
  const mcq = {
    ...common,
    proposedType: 'mcq',
    options: [
      { id: 'o1', text: '54' },
      { id: 'o2', text: '56' },
    ],
    proposedCorrect: { optionId: 'o2' },
  };
  const trueFalse = {
    ...common,
    bbox: null,
    proposedType: 'true_false',
    options: [true, false],
    proposedCorrect: null,
    flags: ['no_answer'],
  };
  const blank = {
    ...common,
    proposedType: 'fill_blank',
    options: [],
    proposedCorrect: { accepted: ['Paris', 'paris'] },
  };

  it('accepts a draft of each type', () => {
    expect(importDraftSchema.parse(mcq)).toEqual(mcq);
    expect(importDraftSchema.parse(trueFalse)).toEqual(trueFalse);
    expect(importDraftSchema.parse(blank)).toEqual(blank);
    expect(importDraftSchema.parse({ ...mcq, proposedCorrect: null }).proposedCorrect).toBeNull();
  });

  it.each([
    ['an answer that names no option', { ...mcq, proposedCorrect: { optionId: 'o3' } }],
    ['one option', { ...mcq, options: [{ id: 'o1', text: '54' }] }],
    [
      'seven options',
      {
        ...mcq,
        options: Array.from({ length: 7 }, (_, i) => ({ id: `o${i + 1}`, text: `${i}` })),
      },
    ],
    [
      'ids out of order',
      {
        ...mcq,
        options: [
          { id: 'o2', text: '54' },
          { id: 'o1', text: '56' },
        ],
      },
    ],
    [
      'another id',
      {
        ...mcq,
        options: [
          { id: 'a', text: '54' },
          { id: 'o2', text: '56' },
        ],
      },
    ],
    [
      'an option over 500 characters',
      { ...mcq, options: [mcq.options[0], { id: 'o2', text: 'x'.repeat(501) }] },
    ],
    ['a stem over 2,000 characters', { ...mcq, stem: 'x'.repeat(2001) }],
    ['a NUL in the stem', { ...mcq, stem: 'a\u0000b' }],
    ['a NUL in the raw text', { ...mcq, rawText: 'a\u0000b' }],
    ['a confidence above 1', { ...mcq, confidence: 1.5 }],
    ['a negative confidence', { ...mcq, confidence: -0.1 }],
    ['page 0', { ...mcq, page: 0 }],
    ['position 0', { ...mcq, position: 0 }],
    ['a fractional page', { ...mcq, page: 1.5 }],
    ['a bbox of 3 numbers', { ...mcq, bbox: [1, 2, 3] }],
    ['a bbox with Infinity', { ...mcq, bbox: [1, 2, 3, Infinity] }],
    ['an unknown flag', { ...mcq, flags: ['guessed'] }],
    ['a repeated flag', { ...mcq, flags: ['duplicate', 'duplicate'] }],
    ['unknown keys', { ...mcq, correct: { optionId: 'o2' } }],
    ['a true/false answer that is not a bool', { ...trueFalse, proposedCorrect: { value: 'T' } }],
    ['true/false options in another order', { ...trueFalse, options: [false, true] }],
    ['blank options', { ...blank, options: ['Paris'] }],
    ['no accepted answers', { ...blank, proposedCorrect: { accepted: [] } }],
    ['an empty accepted answer', { ...blank, proposedCorrect: { accepted: ['  '] } }],
    ['11 accepted answers', { ...blank, proposedCorrect: { accepted: Array(11).fill('a') } }],
    [
      'an accepted answer over 100 characters',
      { ...blank, proposedCorrect: { accepted: ['x'.repeat(101)] } },
    ],
    ['another type', { ...blank, proposedType: 'essay' }],
  ])('refuses %s', (_name, draft) => {
    expect(importDraftSchema.safeParse(draft).success).toBe(false);
  });

  // The worker's golden files (workers/import/tests/golden) hold drafts without rawText, bbox
  // and confidence; with those added, every one must be a draft the API accepts.
  const goldens = import.meta.glob<{ drafts: Record<string, unknown>[] }>(
    '../../../../workers/import/tests/golden/*.json',
    { eager: true, import: 'default' },
  );

  it('accepts every draft in the worker golden files', () => {
    const files = Object.entries(goldens);
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const [file, golden] of files) {
      expect(golden.drafts.length, file).toBeGreaterThan(0);
      for (const draft of golden.drafts) {
        const result = importDraftSchema.safeParse({
          ...draft,
          rawText: '',
          bbox: null,
          confidence: 1,
        });
        expect(result.error, `${file} #${String(draft['position'])}`).toBeUndefined();
      }
    }
  });
});

describe('importWorkerLineSchema', () => {
  it('accepts progress, done and error lines', () => {
    const lines = [
      { stage: 'reading', progress: 10, page: 1, pageCount: 4 },
      { stage: 'ocr', progress: 40, page: 2, pageCount: 4 },
      { stage: 'finding_questions', progress: 70 },
      { stage: 'matching_key', progress: 90 },
      {
        stage: 'done',
        pageCount: 4,
        scannedPages: [2],
        ocrPages: [2],
        skippedPages: [],
        drafts: [],
      },
      {
        stage: 'done',
        pageCount: 3,
        scannedPages: [1, 2, 3],
        ocrPages: [1],
        skippedPages: [2, 3],
        drafts: [],
      },
      { stage: 'error', code: 'unreadable' },
    ];
    for (const line of lines) expect(importWorkerLineSchema.parse(line)).toEqual(line);
  });

  it.each([
    ['progress over 100', { stage: 'reading', progress: 101 }],
    ['fractional progress', { stage: 'reading', progress: 1.5 }],
    ['an unknown stage', { stage: 'parsing', progress: 1 }],
    ['an unknown error code', { stage: 'error', code: 'crashed' }],
    [
      'a done line without pageCount',
      { stage: 'done', scannedPages: [], ocrPages: [], skippedPages: [], drafts: [] },
    ],
    [
      'scanned page 0',
      {
        stage: 'done',
        pageCount: 1,
        scannedPages: [0],
        ocrPages: [],
        skippedPages: [],
        drafts: [],
      },
    ],
    [
      'an invalid draft',
      {
        stage: 'done',
        pageCount: 1,
        scannedPages: [],
        ocrPages: [],
        skippedPages: [],
        drafts: [{}],
      },
    ],
    [
      'a done line without ocrPages',
      { stage: 'done', pageCount: 1, scannedPages: [], skippedPages: [], drafts: [] },
    ],
    [
      'a done line without skippedPages',
      { stage: 'done', pageCount: 1, scannedPages: [], ocrPages: [], drafts: [] },
    ],
    [
      'a done line with an extra key',
      {
        stage: 'done',
        pageCount: 1,
        scannedPages: [],
        ocrPages: [],
        skippedPages: [],
        drafts: [],
        ocrLimit: 5,
      },
    ],
    [
      'a page both read and skipped',
      {
        stage: 'done',
        pageCount: 2,
        scannedPages: [2],
        ocrPages: [2],
        skippedPages: [2],
        drafts: [],
      },
    ],
    [
      'read and skipped pages that are not the scanned pages',
      {
        stage: 'done',
        pageCount: 3,
        scannedPages: [2, 3],
        ocrPages: [2],
        skippedPages: [],
        drafts: [],
      },
    ],
    [
      'OCR page 0',
      {
        stage: 'done',
        pageCount: 1,
        scannedPages: [],
        ocrPages: [0],
        skippedPages: [],
        drafts: [],
      },
    ],
    ['unknown keys', { stage: 'error', code: 'empty', message: 'x' }],
    ['the old "of" key', { stage: 'ocr', progress: 1, page: 2, of: 4 }],
  ])('refuses %s', (_name, line) => {
    expect(importWorkerLineSchema.safeParse(line).success).toBe(false);
  });
});
