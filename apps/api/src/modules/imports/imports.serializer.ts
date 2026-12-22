import {
  IMPORT_JOB_ERROR_CODES,
  type ImportJobErrorCode,
  type ImportJobView,
} from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';

/** Never the file key: only the owner may reach the file, through a signed URL. */
export const IMPORT_JOB_SELECT = {
  id: true,
  examId: true,
  fileName: true,
  fileSize: true,
  status: true,
  stage: true,
  progress: true,
  error: true,
  createdAt: true,
  pageCount: true,
  scannedPages: true,
  retriedAt: true,
} as const satisfies Prisma.ImportJobSelect;

export type ImportJobRow = Prisma.ImportJobGetPayload<{ select: typeof IMPORT_JOB_SELECT }>;

/** Counted by the caller from import_drafts; a job without drafts has none of either. */
export interface ImportDraftCounts {
  draftCount: number;
  /** Drafts with at least one flag. */
  needsAttention: number;
}

const NO_DRAFTS: ImportDraftCounts = { draftCount: 0, needsAttention: 0 };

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
  };
}

/** A failed job's stored error, as one of the codes the client knows. */
function errorCodeOf(job: Pick<ImportJobRow, 'status' | 'error'>): ImportJobErrorCode | null {
  if (job.status !== 'failed' && job.error === null) return null;
  const known = IMPORT_JOB_ERROR_CODES.find((code) => code === job.error);
  return known ?? 'IMPORT_FAILED';
}
