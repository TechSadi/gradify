'use client';

import { CircleAlert, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IMPORT } from './messages';

const { footer: copy } = IMPORT.review;

interface ReviewFooterProps {
  approved: number;
  total: number;
  isApprovingAll: boolean;
  isAdding: boolean;
  /** What went wrong with the last action, safe to show. */
  error: string | null;
  onApproveAll: () => void;
  onAdd: () => void;
}

const spinner = (
  <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
);

/**
 * "12 of 14 questions approved" with Approve all remaining and Add N questions to exam. Sticks to
 * the bottom from 768 px; on phones it ends the list, above the tab bar.
 */
export function ReviewFooter({
  approved,
  total,
  isApprovingAll,
  isAdding,
  error,
  onApproveAll,
  onAdd,
}: ReviewFooterProps) {
  const [count, rest] = copy.approved(approved, total);
  const remaining = total - approved;
  return (
    <div className="z-10 flex flex-col gap-3 rounded-card border bg-card px-4 py-3.5 md:sticky md:bottom-4 md:px-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p className="text-body text-foreground-sub">
          <strong className="font-bold text-foreground">{count}</strong>
          {rest}
        </p>
        <div className="flex w-full flex-wrap gap-2.5 sm:w-auto">
          <Button
            variant="secondary"
            size="sm"
            className="flex-1 sm:flex-none"
            disabled={remaining === 0}
            aria-disabled={isApprovingAll || undefined}
            onClick={() => !isApprovingAll && onApproveAll()}
          >
            {isApprovingAll && spinner}
            {copy.approveAll}
          </Button>
          <Button
            size="sm"
            className="flex-1 px-4 text-body sm:flex-none"
            disabled={approved === 0}
            aria-disabled={isAdding || undefined}
            onClick={() => !isAdding && onAdd()}
          >
            {isAdding && spinner}
            {copy.add(approved)}
          </Button>
        </div>
      </div>
      <div role="alert" className="empty:hidden">
        {error && (
          <p className="flex gap-2 text-[13px] font-semibold text-danger-text">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}
