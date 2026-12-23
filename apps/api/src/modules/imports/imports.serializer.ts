import {
  DEFAULT_MATCH_RULES,
  IMPORT_DRAFT_FLAGS,
  IMPORT_JOB_ERROR_CODES,
  type ImportDraftFlag,
  type ImportDraftView,
  importDraftViewSchema,
  type ImportJobErrorCode,
  type ImportJobView,
  type ImportKind,
  type PageSizes,
  pageSizesSchema,
} from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';

/** Never the file key: only the owner may reach the file, through a signed URL. */
export const IMPORT_JOB_SELECT = {
  id: true,
  examId: true,
  fileName: true,
  fileSize: true,
  mime: true,
  status: true,
  stage: true,
  progress: true,
  error: true,
  createdAt: true,
  pageCount: true,
  pageSizes: true,
  scannedPages: true,
  skippedPages: true,
  retriedAt: true,
} as const satisfies Prisma.ImportJobSelect;

export type ImportJobRow = Prisma.ImportJobGetPayload<{ select: typeof IMPORT_JOB_SELECT }>;

/** Counted by the caller from import_drafts, removed drafts left out. */
export interface ImportDraftCounts {
  draftCount: number;
  /** Drafts with at least one flag. */
  needsAttention: number;
  approvedCount: number;
}

const NO_DRAFTS: ImportDraftCounts = { draftCount: 0, needsAttention: 0, approvedCount: 0 };

/** The drafts a view counts: every one the teacher has not removed. */
export const LISTED_DRAFTS = {
  status: { not: 'removed' },
} as const satisfies Prisma.ImportDraftWhereInput;

export function toImportJobView(
  job: ImportJobRow,
  counts: ImportDraftCounts = NO_DRAFTS,
): ImportJobView {
  return {
    id: job.id,
    examId: job.examId,
    fileName: job.fileName,
    fileSize: job.fileSize,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    errorCode: errorCodeOf(job),
    createdAt: job.createdAt.toISOString(),
    pageCount: job.pageCount,
    scanned: job.scannedPages.length > 0,
    draftCount: counts.draftCount,
    needsAttention: counts.needsAttention,
    // Once: retry sets retriedAt (POST /api/imports/:id/retry).
    canRetry: job.status === 'failed' && job.retriedAt === null,
    kind: kindOf(job.mime),
    pageSizes: kindOf(job.mime) === 'pdf' ? pageSizesOf(job.pageSizes) : null,
    skippedPages: job.skippedPages,
    approvedCount: counts.approvedCount,
    canReview: canReview(job.status, counts.draftCount),
  };
}

/** Drafts can be edited and approved in `review`, and in `failed` when the run kept some. */
export function canReview(status: ImportJobRow['status'], draftCount: number): boolean {
  return status === 'review' || (status === 'failed' && draftCount > 0);
}

export function kindOf(mime: string): ImportKind {
  return mime === 'application/pdf' ? 'pdf' : 'docx';
}

/** The stored page sizes, or null when there are none or they don't parse. */
export function pageSizesOf(value: Prisma.JsonValue | null): PageSizes | null {
  if (value === null) return null;
  const parsed = pageSizesSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A failed job's stored error, as one of the codes the client knows. */
function errorCodeOf(job: Pick<ImportJobRow, 'status' | 'error'>): ImportJobErrorCode | null {
  if (job.status !== 'failed' && job.error === null) return null;
  const known = IMPORT_JOB_ERROR_CODES.find((code) => code === job.error);
  return known ?? 'IMPORT_FAILED';
}

export const IMPORT_DRAFT_SELECT = {
  id: true,
  position: true,
  page: true,
  bbox: true,
  rawText: true,
  proposedType: true,
  stem: true,
  options: true,
  proposedCorrect: true,
  points: true,
  explanation: true,
  matchRules: true,
  confidence: true,
  flags: true,
  status: true,
  questionId: true,
} as const satisfies Prisma.ImportDraftSelect;

export type ImportDraftRow = Prisma.ImportDraftGetPayload<{ select: typeof IMPORT_DRAFT_SELECT }>;

/** Page, then position: the order of the paper. */
export const DRAFT_ORDER = [
  { page: 'asc' },
  { position: 'asc' },
] as const satisfies Prisma.ImportDraftOrderByWithRelationInput[];

const isKnownFlag = (flag: string): flag is ImportDraftFlag =>
  (IMPORT_DRAFT_FLAGS as readonly string[]).includes(flag);

/**
 * A draft for the teacher who owns the import, with its proposed answer. Never for students.
 * The editable columns hold the teacher's edits once there are any. Parsing types the JSON.
 */
export function toImportDraftView(row: ImportDraftRow): ImportDraftView {
  if (row.status === 'removed') throw new Error('A removed draft is never shown');
  return importDraftViewSchema.parse({
    id: row.id,
    position: row.position,
    page: row.page,
    bbox: row.bbox ?? null,
    rawText: row.rawText,
    type: row.proposedType,
    stem: row.stem,
    options: row.options,
    correct: row.proposedCorrect ?? null,
    points: row.points,
    explanation: row.explanation,
    matchRules: row.matchRules ?? { ...DEFAULT_MATCH_RULES },
    confidence: row.confidence,
    flags: row.flags.filter(isKnownFlag),
    status: row.status,
    questionId: row.questionId,
  });
}
