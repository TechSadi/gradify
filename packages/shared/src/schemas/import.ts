import { z } from 'zod';
import {
  IMPORT_CONTENT_TYPES,
  IMPORT_EXTENSIONS,
  IMPORT_MAX_BYTES,
  type ImportContentType,
} from '../constants';
import type { ImportStage } from '../types/realtime';

// Uploads for the PDF/Word import (docs/ARCHITECTURE.md, Import and OCR pipeline).

export const MAX_IMPORT_FILE_NAME_LENGTH = 255;

export const IMPORT_STATUSES = [
  'uploaded',
  'queued',
  'processing',
  'review',
  'done',
  'failed',
] as const;
export type ImportJobStatus = (typeof IMPORT_STATUSES)[number];

export const IMPORT_STAGES = [
  'reading',
  'ocr',
  'finding_questions',
  'matching_key',
] as const satisfies readonly ImportStage[];

/** The error codes a job can end with. */
export const IMPORT_JOB_ERROR_CODES = ['IMPORT_FILE_INVALID', 'IMPORT_FAILED'] as const;
export type ImportJobErrorCode = (typeof IMPORT_JOB_ERROR_CODES)[number];

/**
 * `imports/<userId>/<uploadId>/original.<pdf|docx>`. The server makes every key and checks that
 * the user id is the caller's; this only checks the shape.
 */
export const IMPORT_KEY_PATTERN =
  /^imports\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/original\.(pdf|docx)$/;

/** The accepted type of a file name, from its extension (case ignored), or null. */
export function importContentTypeOf(fileName: string): ImportContentType | null {
  const dot = fileName.lastIndexOf('.');
  if (dot === -1) return null;
  const extension = fileName.slice(dot + 1).toLowerCase();
  return IMPORT_CONTENT_TYPES.find((type) => IMPORT_EXTENSIONS[type] === extension) ?? null;
}

// No control characters (C0, DEL, C1): the name is shown back and sent in a download header.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

const fileNameSchema = z
  .string()
  .trim()
  .min(1, 'Choose a file.')
  .max(MAX_IMPORT_FILE_NAME_LENGTH, `Use ${MAX_IMPORT_FILE_NAME_LENGTH} characters or fewer.`)
  .refine((value) => !CONTROL_CHARACTERS.test(value), 'This file name can’t be used.');

const contentTypeSchema = z.enum(IMPORT_CONTENT_TYPES);

/** POST /api/imports/upload-url. */
export const importUploadUrlRequestSchema = z
  .strictObject({
    examId: z.uuid(),
    fileName: fileNameSchema,
    contentType: contentTypeSchema,
    size: z.int().min(1, 'This file is empty.').max(IMPORT_MAX_BYTES, 'Upload a file up to 20 MB.'),
  })
  .refine((value) => importContentTypeOf(value.fileName) === value.contentType, {
    path: ['fileName'],
    message: 'Upload a PDF or Word (.docx) file.',
  });
export type ImportUploadUrlRequest = z.infer<typeof importUploadUrlRequestSchema>;

/** The browser PUTs the file to `url` with exactly these headers before `expiresAt`. */
export const importUploadUrlResponseSchema = z.strictObject({
  key: z.string().regex(IMPORT_KEY_PATTERN),
  url: z.url(),
  headers: z.strictObject({
    'Content-Type': contentTypeSchema,
    'Content-Length': z.string().regex(/^[1-9]\d*$/),
  }),
  expiresAt: z.iso.datetime(),
});
export type ImportUploadUrlResponse = z.infer<typeof importUploadUrlResponseSchema>;

/** POST /api/imports, once the PUT has finished. `name` is the file's name, for display only. */
export const createImportRequestSchema = z.strictObject({
  examId: z.uuid(),
  key: z.string().max(200).regex(IMPORT_KEY_PATTERN),
  name: fileNameSchema,
});
export type CreateImportRequest = z.infer<typeof createImportRequestSchema>;

/** An import job as the teacher sees it. Never the storage key. */
export const importJobViewSchema = z.strictObject({
  id: z.uuid(),
  examId: z.uuid(),
  fileName: z.string(),
  fileSize: z.int().min(0),
  status: z.enum(IMPORT_STATUSES),
  stage: z.enum(IMPORT_STAGES).nullable(),
  progress: z.int().min(0).max(100),
  errorCode: z.enum(IMPORT_JOB_ERROR_CODES).nullable(),
  createdAt: z.iso.datetime(),
});
export type ImportJobView = z.infer<typeof importJobViewSchema>;
