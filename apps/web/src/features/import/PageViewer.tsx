'use client';

import { type ImportDraftView, type ImportJobView, validateQuestion } from '@gradify/shared';
import { ChevronLeft, ChevronRight, ImageOff, type LucideIcon, ScanText } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useImportPage } from './api';
import { shownFlags } from './DraftBadges';
import { toQuestion } from './DraftCard';
import { IMPORT } from './messages';

const { viewer: copy } = IMPORT.review;

interface PageViewerProps {
  job: ImportJobView;
  page: number;
  onPageChange: (page: number) => void;
  drafts: readonly ImportDraftView[];
  selectedId: string | null;
  onSelectDraft: (draftId: string) => void;
}

const fraction = (value: number, of: number) => Math.min(1, Math.max(0, value / of));
const percent = (value: number) => `${Math.round(value * 10_000) / 100}%`;

/**
 * A bbox in PDF points as percentages of its page (the page as shown, rotation applied), for a
 * box over the page's picture. Font boxes can overhang the page by a few points: each corner is
 * kept on the page.
 */
export function boxStyle(
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  [width, height]: readonly [number, number],
) {
  const left = fraction(x0, width);
  const top = fraction(y0, height);
  return {
    left: percent(left),
    top: percent(top),
    width: percent(Math.max(0, fraction(x1, width) - left)),
    height: percent(Math.max(0, fraction(y1, height) - top)),
  };
}

const PANEL = 'flex flex-col gap-3 rounded-card border bg-card p-4';

/**
 * The original file beside the drafts (DESIGN-NOTES 2.2 row 12). A PDF shows one page with a
 * box around each question found on it; a Word file has no pages, so it shows the text the
 * selected question was read from.
 */
/** A flag to check, or something the builder would refuse, such as a missing answer. */
function needsAttention(draft: ImportDraftView): boolean {
  return shownFlags(draft.flags).length > 0 || validateQuestion(toQuestion(draft)).length > 0;
}

export function PageViewer(props: PageViewerProps) {
  const { job, drafts, selectedId } = props;
  if (job.kind === 'docx') {
    const selected = drafts.find(({ id }) => id === selectedId);
    return (
      <section aria-labelledby="viewer-title" className={PANEL}>
        <h2 id="viewer-title" className="text-[13px] font-semibold text-muted-foreground">
          {copy.text}
        </h2>
        <pre
          tabIndex={0}
          aria-labelledby="viewer-title"
          className="max-h-[60vh] overflow-y-auto rounded-[10px] bg-surface px-4 py-3.5 font-sans text-body leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {selected?.rawText.trim() || copy.noText}
        </pre>
      </section>
    );
  }
  return <PdfViewer {...props} />;
}

function PdfViewer({
  job,
  page,
  onPageChange,
  drafts,
  selectedId,
  onSelectDraft,
}: PageViewerProps) {
  const total = job.pageCount ?? 1;
  const isSkipped = job.skippedPages.includes(page);

  return (
    <section aria-labelledby="viewer-title" className={PANEL}>
      <div className="flex items-center justify-between gap-2">
        <h2
          id="viewer-title"
          aria-live="polite"
          className="min-w-0 text-[13px] font-semibold text-muted-foreground"
        >
          {copy.page(page, total)}
        </h2>
        <div className="-my-1.5 -mr-1.5 flex">
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={copy.previous}
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={copy.next}
            disabled={page >= total}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      {isSkipped ? (
        <Placeholder icon={ScanText}>{copy.skipped}</Placeholder>
      ) : (
        <PageImage
          // A new page starts again: no error left over from the last one.
          key={page}
          job={job}
          page={page}
          drafts={drafts.filter((draft) => draft.page === page)}
          numberOf={(id) => drafts.findIndex((draft) => draft.id === id) + 1}
          selectedId={selectedId}
          onSelectDraft={onSelectDraft}
        />
      )}
    </section>
  );
}

interface PageImageProps {
  job: ImportJobView;
  page: number;
  drafts: readonly ImportDraftView[];
  numberOf: (draftId: string) => number;
  selectedId: string | null;
  onSelectDraft: (draftId: string) => void;
}

function PageImage({ job, page, drafts, numberOf, selectedId, onSelectDraft }: PageImageProps) {
  const { data, isError, refetch, isFetching } = useImportPage(job.id, page, true);
  // An image that won't load is usually an expired URL: one new URL, then the error.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [hasRetried, setHasRetried] = useState(false);
  const size = job.pageSizes?.[page - 1];
  const imageFailed = data !== undefined && failedUrl === data.url;

  if (isError || (imageFailed && hasRetried && !isFetching)) {
    return (
      <Placeholder icon={ImageOff} role="alert">
        <span>{copy.failed}</span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setFailedUrl(null);
            setHasRetried(false);
            void refetch();
          }}
        >
          {copy.retry}
        </Button>
      </Placeholder>
    );
  }
  if (!data || imageFailed) {
    return (
      <div role="status">
        <span className="sr-only">{copy.loading}</span>
        <Skeleton className="aspect-[1/1.414] w-full rounded-[10px]" />
      </div>
    );
  }

  return (
    <div
      className="relative overflow-hidden rounded-[10px] border bg-surface"
      style={size ? { aspectRatio: `${size[0]} / ${size[1]}` } : undefined}
    >
      {/* A signed URL from storage, which next/image can't optimise. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={data.url}
        alt={copy.alt(page)}
        className="block size-full object-contain"
        onError={() => {
          setFailedUrl(data.url);
          if (!hasRetried) {
            setHasRetried(true);
            void refetch();
          }
        }}
      />
      {size &&
        drafts.map((draft) => {
          if (!draft.bbox) return null;
          const isSelected = draft.id === selectedId;
          return (
            <button
              key={draft.id}
              type="button"
              aria-label={copy.box(numberOf(draft.id))}
              aria-pressed={isSelected}
              onClick={() => onSelectDraft(draft.id)}
              style={boxStyle(draft.bbox, size)}
              className={cn(
                'absolute rounded-[6px] border-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
                isSelected
                  ? 'border-sky bg-sky/10'
                  : needsAttention(draft)
                    ? 'border-amber hover:bg-amber/10'
                    : 'border-transparent hover:border-sky/60',
              )}
            />
          );
        })}
    </div>
  );
}

function Placeholder({
  icon: Icon,
  role,
  children,
}: {
  icon: LucideIcon;
  role?: 'alert';
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      className="flex aspect-[1/1.2] flex-col items-center justify-center gap-3 rounded-[10px] bg-surface px-6 text-center text-body font-semibold text-foreground-sub"
    >
      <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
      {children}
    </div>
  );
}
