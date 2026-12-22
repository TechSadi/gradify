import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_BYTES } from '../constants';
import {
  createImportRequestSchema,
  importJobViewSchema,
  importUploadUrlRequestSchema,
  importUploadUrlResponseSchema,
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
  };

  it('describes a job', () => {
    expect(importJobViewSchema.parse(view)).toEqual(view);
    const failed = {
      ...view,
      status: 'failed',
      stage: 'ocr',
      progress: 40,
      errorCode: 'IMPORT_FAILED',
    };
    expect(importJobViewSchema.parse(failed)).toEqual(failed);
  });

  it('never carries the storage key', () => {
    expect(importJobViewSchema.safeParse({ ...view, fileKey: 'imports/x' }).success).toBe(false);
  });
});
