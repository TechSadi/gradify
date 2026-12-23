/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES } from '../constants';
import {
  createImportRequestSchema,
  importAddToExamResultSchema,
  importApproveAllResultSchema,
  importDraftListSchema,
  importDraftSchema,
  importDraftUpdateSchema,
  importDraftViewSchema,
  importJobViewSchema,
  importPageUrlSchema,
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
    kind: 'pdf',
    pageSizes: null,
    skippedPages: [],
    approvedCount: 0,
    canReview: false,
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
      pageSizes: [
        [595.28, 841.89],
        [595.28, 841.89],
        [612, 792],
        [612, 792],
      ],
      skippedPages: [4],
      approvedCount: 5,
      canReview: true,
    };
    expect(importJobViewSchema.parse(review)).toEqual(review);
    const docx = { ...review, kind: 'docx', pageSizes: null, skippedPages: [] };
    expect(importJobViewSchema.parse(docx)).toEqual(docx);
  });

  it.each([
    ['a missing draft count', { draftCount: undefined }],
    ['a negative draft count', { draftCount: -1 }],
    ['a fractional attention count', { needsAttention: 1.5 }],
    ['a page count of 0', { pageCount: 0 }],
    ['scanned as a string', { scanned: 'yes' }],
    ['a missing canRetry', { canRetry: undefined }],
    ['an unknown error code', { status: 'failed', errorCode: 'IMPORT_NOT_RETRYABLE' }],
    ['another kind', { kind: 'txt' }],
    ['a missing canReview', { canReview: undefined }],
    ['a missing approved count', { approvedCount: undefined }],
    ['a page size of 0', { pageSizes: [[0, 792]] }],
    ['a page size of one number', { pageSizes: [[612]] }],
    ['skipped page 0', { skippedPages: [0] }],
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

  const workerDraft = {
    position: 1,
    page: 1,
    bbox: [56, 100, 539, 140],
    rawText: '1. Water is wet. True / False',
    stem: 'Water is wet.',
    confidence: 0.7,
    flags: ['no_answer'],
    proposedType: 'true_false',
    options: [true, false],
    proposedCorrect: null,
  };

  it('accepts a done line with page sizes, or with null for DOCX', () => {
    const done = {
      stage: 'done',
      pageCount: 2,
      pageSizes: [
        [595.28, 841.89],
        [612, 792],
      ],
      scannedPages: [],
      ocrPages: [],
      skippedPages: [],
      drafts: [workerDraft],
    };
    expect(importWorkerLineSchema.parse(done)).toEqual(done);
    expect(importWorkerLineSchema.parse({ ...done, pageSizes: null })).toEqual({
      ...done,
      pageSizes: null,
    });
  });

  it('accepts partial lines with the drafts found so far', () => {
    const partial = { stage: 'partial', drafts: [workerDraft], pageSizes: [[612, 792]] };
    expect(importWorkerLineSchema.parse(partial)).toEqual(partial);
    const docx = { stage: 'partial', drafts: [], pageSizes: null };
    expect(importWorkerLineSchema.parse(docx)).toEqual(docx);
  });

  it.each([
    ['a partial line without page sizes', { stage: 'partial', drafts: [] }],
    ['a partial line without drafts', { stage: 'partial', pageSizes: null }],
    ['a partial line with an invalid draft', { stage: 'partial', drafts: [{}], pageSizes: null }],
    [
      'a partial line with progress',
      { stage: 'partial', drafts: [], pageSizes: null, progress: 5 },
    ],
    ['a negative page size', { stage: 'partial', drafts: [], pageSizes: [[-1, 792]] }],
  ])('refuses %s', (_name, line) => {
    expect(importWorkerLineSchema.safeParse(line).success).toBe(false);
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

const DRAFT_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b';
const QUESTION_ID = '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c';

describe('importDraftViewSchema', () => {
  const common = {
    id: DRAFT_ID,
    position: 3,
    page: 2,
    bbox: [56, 120.5, 539, 180],
    rawText: '3. What is 7 x 8?\nA. 54\nB. 56',
    stem: 'What is 7 x 8?',
    points: 1,
    explanation: null,
    matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
    confidence: 0.92,
    flags: [],
    status: 'pending',
    questionId: null,
  };
  const mcq = {
    ...common,
    type: 'mcq',
    options: [
      { id: 'o1', text: '54' },
      { id: 'o2', text: '56' },
    ],
    correct: { optionId: 'o2' },
  };
  const trueFalse = {
    ...common,
    bbox: null,
    type: 'true_false',
    options: [true, false],
    correct: null,
    flags: ['no_answer', 'ocr'],
  };
  const blank = {
    ...common,
    type: 'fill_blank',
    options: [],
    correct: { accepted: ['Paris'] },
    status: 'approved',
    questionId: QUESTION_ID,
  };

  it('describes a draft of each type, with the builder’s fields', () => {
    expect(importDraftViewSchema.parse(mcq)).toEqual(mcq);
    expect(importDraftViewSchema.parse(trueFalse)).toEqual(trueFalse);
    expect(importDraftViewSchema.parse(blank)).toEqual(blank);
    expect(importDraftListSchema.parse({ drafts: [mcq, blank] })).toEqual({
      drafts: [mcq, blank],
    });
  });

  it('fills the default match rules', () => {
    const { matchRules: _rules, ...withoutRules } = blank;

    expect(importDraftViewSchema.parse(withoutRules)).toEqual(blank);
  });

  it.each([
    ['a removed draft', { ...mcq, status: 'removed' }],
    ['a worker key', { ...mcq, proposedType: 'mcq' }],
    ['a confidence above 1', { ...mcq, confidence: 1.2 }],
    ['an id that is not a uuid', { ...mcq, id: 'draft-1' }],
    ['an unknown flag', { ...mcq, flags: ['guessed'] }],
    ['true/false options on an MCQ', { ...mcq, options: [true, false] }],
  ])('refuses %s', (_name, draft) => {
    expect(importDraftViewSchema.safeParse(draft).success).toBe(false);
  });
});

describe('importDraftUpdateSchema', () => {
  it.each([
    ['the stem', { stem: 'What is 8 x 8?' }],
    ['the answer', { correct: { optionId: 'o1' } }],
    ['clearing the answer', { correct: null }],
    ['the type with its options', { type: 'true_false', options: [true, false] }],
    ['MCQ options', { options: [{ id: 'o1', text: 'A' }] }],
    ['accepted answers', { correct: { accepted: ['Paris'] } }],
    ['points', { points: 5 }],
    ['the explanation', { explanation: 'Because.' }],
    [
      'the match rules',
      { matchRules: { caseSensitive: true, ignoreAccents: false, ignorePunctuation: true } },
    ],
  ])('accepts %s', (_name, body) => {
    expect(importDraftUpdateSchema.safeParse(body).success).toBe(true);
  });

  it('trims the stem and clears an empty explanation', () => {
    expect(importDraftUpdateSchema.parse({ stem: '  Hi ', explanation: '' })).toEqual({
      stem: 'Hi',
      explanation: null,
    });
  });

  it.each([
    ['nothing', {}],
    ['an unknown key', { stem: 'a', status: 'approved' }],
    ['another type', { type: 'essay' }],
    ['points of 0', { points: 0 }],
    ['points over 100', { points: 101 }],
    ['a stem over 2,000 characters', { stem: 'x'.repeat(2001) }],
    ['a NUL in the stem', { stem: 'a\u0000b' }],
    [
      'seven options',
      { options: Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, text: 'a' })) },
    ],
    [
      'repeated option ids',
      {
        options: [
          { id: 'o1', text: 'a' },
          { id: 'o1', text: 'b' },
        ],
      },
    ],
    ['11 accepted answers', { correct: { accepted: Array(11).fill('a') } }],
    ['an answer of another shape', { correct: { option: 'o1' } }],
    ['an explanation over 2,000 characters', { explanation: 'x'.repeat(2001) }],
    ['the confidence', { confidence: 1 }],
    ['the question id', { questionId: QUESTION_ID }],
  ])('refuses %s', (_name, body) => {
    expect(importDraftUpdateSchema.safeParse(body).success).toBe(false);
  });
});

describe('review results', () => {
  const draft = {
    id: DRAFT_ID,
    position: 1,
    page: 1,
    bbox: null,
    rawText: '',
    type: 'true_false',
    stem: 'Water is wet.',
    options: [true, false],
    correct: { value: true },
    points: 1,
    explanation: null,
    matchRules: { caseSensitive: false, ignoreAccents: true, ignorePunctuation: false },
    confidence: 1,
    flags: [],
    status: 'approved',
    questionId: null,
  };

  it('describes approve-all', () => {
    const result = { approved: 1, needsFixing: 2, drafts: [draft] };
    expect(importApproveAllResultSchema.parse(result)).toEqual(result);
    expect(importApproveAllResultSchema.safeParse({ ...result, approved: -1 }).success).toBe(false);
  });

  it('describes add-to-exam', () => {
    const result = { added: 12, examId: EXAM_ID };
    expect(importAddToExamResultSchema.parse(result)).toEqual(result);
    expect(importAddToExamResultSchema.safeParse({ ...result, added: 0 }).success).toBe(false);
  });

  it('describes a page URL, https only', () => {
    const page = {
      url: 'https://s3.eu-central-003.backblazeb2.com/uploads/imports/x/pages/1.png?X-Amz-Expires=600',
      expiresAt: '2026-12-22T10:10:00.000Z',
    };
    expect(importPageUrlSchema.parse(page)).toEqual(page);
    expect(
      importPageUrlSchema.safeParse({ ...page, url: 'http://storage.test/pages/1.png' }).success,
    ).toBe(false);
    expect(importPageUrlSchema.safeParse({ ...page, expiresAt: 'soon' }).success).toBe(false);
  });
});
