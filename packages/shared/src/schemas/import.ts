import { z } from 'zod';
import {
  IMPORT_CONTENT_TYPES,
  IMPORT_EXTENSIONS,
  IMPORT_MAX_BYTES,
  MAX_ACCEPTED_ANSWERS,
  MAX_EXPLANATION_LENGTH,
  MAX_MCQ_OPTIONS,
  MAX_OPTION_LENGTH,
  MAX_STEM_LENGTH,
  MIN_MCQ_OPTIONS,
  type ImportContentType,
} from '../constants';
import type { ImportStage } from '../types/realtime';
import {
  acceptedAnswerSchema,
  blankCorrectSchema,
  blankOptionsSchema,
  choiceAnswerSchema,
  DRAFT_QUESTION_SCHEMAS,
  matchRulesSchema,
  mcqOptionsSchema,
  pointsSchema,
  QUESTION_TYPES,
  trueFalseAnswerSchema,
  trueFalseOptionsSchema,
} from './question';
import { clearableText, hasNoNul, limitedText, NUL_MESSAGE } from './text';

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

/** The most pages a worker line may describe; the line size cap is what really bounds it. */
export const MAX_IMPORT_PAGES = 10_000;

/** `[width, height]` of each page in PDF points (1/72 inch), page 1 first. */
export const pageSizesSchema = z
  .array(z.tuple([z.number().positive(), z.number().positive()]))
  .max(MAX_IMPORT_PAGES);
export type PageSizes = z.infer<typeof pageSizesSchema>;

/** The type of file an import read. */
export const IMPORT_KINDS = ['pdf', 'docx'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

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
  /** Known once the worker has read the file. */
  pageCount: z.int().min(1).nullable(),
  /** True when any page had no text layer (read with OCR, or skipped over the monthly limit). */
  scanned: z.boolean(),
  /** Drafts the teacher has not removed. */
  draftCount: z.int().min(0),
  /** Drafts not removed with at least one flag. */
  needsAttention: z.int().min(0),
  /** A failed job that was not retried yet (POST /api/imports/:id/retry, once). */
  canRetry: z.boolean(),
  kind: z.enum(IMPORT_KINDS),
  /** Known once the worker has read a PDF; null for DOCX, and before. */
  pageSizes: pageSizesSchema.nullable(),
  /** Scanned pages not read because of the monthly OCR limit: "Not read". */
  skippedPages: z.array(z.int().min(1)),
  /** Drafts approved and not removed. */
  approvedCount: z.int().min(0),
  /** The drafts can be edited and approved: `review`, or `failed` with drafts kept. */
  canReview: z.boolean(),
});
export type ImportJobView = z.infer<typeof importJobViewSchema>;

// The import worker's output (workers/import): one JSON object per stdout line.

/** Flags a draft can carry (`import_drafts.flags`). */
export const IMPORT_DRAFT_FLAGS = [
  'ocr',
  'low_confidence',
  'no_answer',
  'ambiguous_type',
  'duplicate',
  'duplicate_options',
  'too_long',
] as const;
export type ImportDraftFlag = (typeof IMPORT_DRAFT_FLAGS)[number];

/** Why the worker gave up on a file. It prints the error line, then exits with 1. */
export const IMPORT_WORKER_ERROR_CODES = ['unreadable', 'empty', 'too_large'] as const;
export type ImportWorkerErrorCode = (typeof IMPORT_WORKER_ERROR_CODES)[number];

const pageSchema = z.int().min(1);
/** `[x0, y0, x1, y1]` in PDF points from the page's top left, or null (DOCX). */
export const bboxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable();

const draftCommon = {
  position: z.int().min(1),
  /** 1-based; always 1 for DOCX. */
  page: pageSchema,
  /** [x0, y0, x1, y1] in PDF points, or null (DOCX). */
  bbox: bboxSchema,
  rawText: z.string().refine(hasNoNul, NUL_MESSAGE),
  stem: limitedText(MAX_STEM_LENGTH),
  confidence: z.number().min(0).max(1),
  flags: z
    .array(z.enum(IMPORT_DRAFT_FLAGS))
    .max(IMPORT_DRAFT_FLAGS.length)
    .refine((flags) => new Set(flags).size === flags.length, 'Flags must be unique.'),
};

/** The worker numbers options o1..o6 in the order of their labels. */
const importOptionSchema = z.strictObject({
  id: z.string().regex(/^o[1-6]$/),
  text: limitedText(MAX_OPTION_LENGTH),
});

const importMcqDraftSchema = z
  .strictObject({
    ...draftCommon,
    proposedType: z.literal('mcq'),
    options: z
      .array(importOptionSchema)
      .min(MIN_MCQ_OPTIONS)
      .max(MAX_MCQ_OPTIONS)
      .refine(
        (options) => options.every(({ id }, index) => id === `o${index + 1}`),
        'Option ids must be o1, o2, … in order.',
      ),
    proposedCorrect: choiceAnswerSchema.nullable(),
  })
  .refine(
    ({ options, proposedCorrect }) =>
      proposedCorrect === null || options.some(({ id }) => id === proposedCorrect.optionId),
    { path: ['proposedCorrect'], message: 'The answer must be one of the options.' },
  );

const importTrueFalseDraftSchema = z.strictObject({
  ...draftCommon,
  proposedType: z.literal('true_false'),
  options: trueFalseOptionsSchema,
  proposedCorrect: trueFalseAnswerSchema.nullable(),
});

const importBlankDraftSchema = z.strictObject({
  ...draftCommon,
  proposedType: z.literal('fill_blank'),
  options: blankOptionsSchema,
  proposedCorrect: z
    .strictObject({
      accepted: z.array(acceptedAnswerSchema.min(1)).min(1).max(MAX_ACCEPTED_ANSWERS),
    })
    .nullable(),
});

/**
 * One question the worker found. `proposedCorrect` comes only from an answer key in the file;
 * without one it is null and the draft is flagged `no_answer`.
 */
export const importDraftSchema = z.discriminatedUnion('proposedType', [
  importMcqDraftSchema,
  importTrueFalseDraftSchema,
  importBlankDraftSchema,
]);
export type ImportDraft = z.infer<typeof importDraftSchema>;

const progressLineSchema = z.strictObject({
  stage: z.enum(IMPORT_STAGES),
  progress: z.int().min(0).max(100),
  page: pageSchema.optional(),
  pageCount: pageSchema.optional(),
});

/**
 * The drafts found so far, after the text is read and after each OCR page. Each replaces the one
 * before; kept only so a run that fails later loses nothing. Not a progress stage.
 */
const partialLineSchema = z.strictObject({
  stage: z.literal('partial'),
  drafts: z.array(importDraftSchema),
  /** Null for DOCX. */
  pageSizes: pageSizesSchema.nullable(),
});

const doneLineSchema = z
  .strictObject({
    stage: z.literal('done'),
    pageCount: pageSchema,
    /** One per page; null for DOCX. Missing from workers older than step 4.5. */
    pageSizes: pageSizesSchema.nullable().optional(),
    /** Pages with almost no text layer: they need OCR. */
    scannedPages: z.array(pageSchema),
    /** Scanned pages the worker read with OCR (added to the monthly OCR page count). */
    ocrPages: z.array(pageSchema),
    /** Scanned pages over the OCR limit: "Not read: monthly scan limit reached". */
    skippedPages: z.array(pageSchema),
    drafts: z.array(importDraftSchema),
  })
  .refine(
    ({ scannedPages, ocrPages, skippedPages }) => {
      const read = new Set(ocrPages);
      const both = [...ocrPages, ...skippedPages];
      return (
        !skippedPages.some((page) => read.has(page)) &&
        new Set(both).size === both.length &&
        both.length === new Set(scannedPages).size &&
        both.every((page) => scannedPages.includes(page))
      );
    },
    { message: 'OCR and skipped pages must split the scanned pages.' },
  );

const errorLineSchema = z.strictObject({
  stage: z.literal('error'),
  code: z.enum(IMPORT_WORKER_ERROR_CODES),
});

/** One line of the worker's stdout: progress and partial lines, then done or error. */
export const importWorkerLineSchema = z.discriminatedUnion('stage', [
  progressLineSchema,
  partialLineSchema,
  doneLineSchema,
  errorLineSchema,
]);
export type ImportWorkerLine = z.infer<typeof importWorkerLineSchema>;

// Review (docs/ARCHITECTURE.md › Import and OCR pipeline, review and approve). Teacher only:
// these carry the correct answer.

export const IMPORT_DRAFT_VIEW_STATUSES = ['pending', 'approved'] as const;
export type ImportDraftViewStatus = (typeof IMPORT_DRAFT_VIEW_STATUSES)[number];

const draftViewFields = {
  id: z.uuid(),
  position: z.int().min(1),
  page: pageSchema,
  bbox: bboxSchema,
  rawText: z.string(),
  confidence: z.number().min(0).max(1),
  flags: z.array(z.enum(IMPORT_DRAFT_FLAGS)),
  status: z.enum(IMPORT_DRAFT_VIEW_STATUSES),
  /** Set once the draft was added to the exam as this question. */
  questionId: z.uuid().nullable(),
};

/**
 * A draft as the review screen edits it: the builder's question (type, stem, options, correct,
 * points, explanation, matchRules) plus where it came from. Removed drafts are never listed.
 */
export const importDraftViewSchema = z.discriminatedUnion('type', [
  DRAFT_QUESTION_SCHEMAS[0].extend(draftViewFields),
  DRAFT_QUESTION_SCHEMAS[1].extend(draftViewFields),
  DRAFT_QUESTION_SCHEMAS[2].extend(draftViewFields),
]);
export type ImportDraftView = z.infer<typeof importDraftViewSchema>;

/** GET /api/imports/:id/drafts: ordered by page, then position. */
export const importDraftListSchema = z.strictObject({ drafts: z.array(importDraftViewSchema) });
export type ImportDraftList = z.infer<typeof importDraftListSchema>;

/**
 * PATCH /api/imports/:id/drafts/:draftId: any of the builder's fields. The server merges them
 * into the draft and checks the result with draftQuestionSchema; when `type` changes, options
 * and correct go back to that type's defaults unless they are sent too.
 */
export const importDraftUpdateSchema = z
  .strictObject({
    type: z.enum(QUESTION_TYPES).optional(),
    stem: limitedText(MAX_STEM_LENGTH).optional(),
    options: z.union([trueFalseOptionsSchema, mcqOptionsSchema, blankOptionsSchema]).optional(),
    correct: z
      .union([choiceAnswerSchema, trueFalseAnswerSchema, blankCorrectSchema])
      .nullable()
      .optional(),
    points: pointsSchema.optional(),
    explanation: clearableText(MAX_EXPLANATION_LENGTH).optional(),
    matchRules: matchRulesSchema.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Change at least one field.',
  });
export type ImportDraftUpdate = z.infer<typeof importDraftUpdateSchema>;

/** POST /api/imports/:id/drafts/approve-all. `needsFixing`: pending drafts left unapproved. */
export const importApproveAllResultSchema = z.strictObject({
  approved: z.int().min(0),
  needsFixing: z.int().min(0),
  drafts: z.array(importDraftViewSchema),
});
export type ImportApproveAllResult = z.infer<typeof importApproveAllResultSchema>;

/** POST /api/imports/:id/add-to-exam. */
export const importAddToExamResultSchema = z.strictObject({
  added: z.int().min(1),
  examId: z.uuid(),
});
export type ImportAddToExamResult = z.infer<typeof importAddToExamResultSchema>;

/** GET /api/imports/:id/pages/:n: a short-lived signed URL of the page's PNG. */
export const importPageUrlSchema = z.strictObject({
  url: z.url({ protocol: /^https$/ }),
  expiresAt: z.iso.datetime(),
});
export type ImportPageUrl = z.infer<typeof importPageUrlSchema>;
