import type { ImportDraft } from '@gradify/shared';
import type { Prisma } from '../../generated/prisma/client';

/**
 * What a retry keeps (docs/ARCHITECTURE.md › Import and OCR pipeline): drafts the teacher
 * approved, edited or removed, and any already added to the exam. A removed draft stays removed,
 * so the next run doesn't make it again. Everything else is the worker's own output and the next
 * run makes it again.
 */
export const UNKEPT_DRAFTS = {
  edited: false,
  questionId: null,
  status: { notIn: ['approved', 'removed'] },
} as const satisfies Prisma.ImportDraftWhereInput;

/** A stem for comparing: trimmed, spaces collapsed, lower case. */
export function normalizeStem(stem: string): string {
  return stem.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface KeptDraft {
  page: number;
  position: number;
  stem: string;
}

/**
 * The worker's drafts that the kept ones don't already hold (same page and normalized stem),
 * numbered after them so the order (page, then position) puts every new draft after the kept
 * ones of its page and keeps the worker's order among the new.
 */
export function mergeIncoming(kept: readonly KeptDraft[], incoming: readonly ImportDraft[]) {
  if (kept.length === 0) return [...incoming];
  const known = new Set(kept.map(({ page, stem }) => `${page}\u0000${normalizeStem(stem)}`));
  const offset = Math.max(...kept.map(({ position }) => position));
  return incoming
    .filter(({ page, stem }) => !known.has(`${page}\u0000${normalizeStem(stem)}`))
    .map((draft) => ({ ...draft, position: draft.position + offset }));
}
