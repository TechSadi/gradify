import type { ImportJobView } from '@gradify/shared';
import { Check, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { IMPORT } from './messages';

export type RowState = 'done' | 'current' | 'pending';
interface Row {
  key: keyof typeof IMPORT.processing.rows;
  label: string;
  state: RowState;
}

const KB = 1024;
const MB = KB * 1024;
const { processing: copy } = IMPORT;

/** The worker's stages in order; "reading" comes before every row after the upload. */
const STAGE_ORDER = ['reading', 'ocr', 'finding_questions', 'matching_key'] as const;
const ROW_STAGES = { ocr: 'ocr', finding: 'finding_questions', matching: 'matching_key' } as const;

/**
 * The step rows (DESIGN-NOTES 2.2 row 12). "File uploaded" is always done. The OCR row only
 * shows for a scanned file or while the worker is on it (decided in step 4.4). While the file is
 * read, the first row after the upload is current; while queued, nothing is.
 */
export function processingRows(job: ImportJobView): Row[] {
  const keys = (['ocr', 'finding', 'matching'] as const).filter(
    (key) => key !== 'ocr' || job.scanned || job.stage === 'ocr',
  );
  const at = job.stage === null ? -1 : STAGE_ORDER.indexOf(job.stage);
  const rest = keys.map((key, index): Row => {
    const own = STAGE_ORDER.indexOf(ROW_STAGES[key]);
    let state: RowState = own < at ? 'done' : own === at ? 'current' : 'pending';
    if (job.stage === 'reading' && index === 0) state = 'current';
    return { key, label: copy.rows[key], state };
  });
  return [{ key: 'uploaded', label: copy.rows.uploaded, state: 'done' }, ...rest];
}

function formatSize(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / KB))} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/** "4 pages · 2.8 MB · scanned"; the page count and "scanned" only once the worker knows. */
export function formatFileMeta(job: ImportJobView): string {
  return [
    job.pageCount === null ? null : copy.pages(job.pageCount),
    formatSize(job.fileSize),
    job.scanned ? copy.scanned : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The file being imported: shared by the Processing step and a failed import. */
export function FileTile({ job, children }: { job: ImportJobView; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3.5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-input bg-amber-soft text-amber-text">
        <FileText aria-hidden="true" className="size-[22px]" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-bold break-words">{job.fileName}</p>
        <p className="text-[13px] text-muted-foreground">{formatFileMeta(job)}</p>
      </div>
      {children}
    </div>
  );
}

/** Step 2 of an import: the worker's live progress (DESIGN-NOTES 2.2 row 12). */
export function ProcessingStep({ job }: { job: ImportJobView }) {
  const rows = processingRows(job);
  const current = rows.find((row) => row.state === 'current');
  const percent = job.status === 'queued' ? 0 : job.progress;

  return (
    <section
      aria-label={IMPORT.steps[1]}
      className="flex flex-col gap-[18px] rounded-card border bg-card p-4 md:p-7"
    >
      <FileTile job={job}>
        <span aria-hidden="true" className="text-[14px] font-bold tabular-nums">
          {copy.percent(percent)}
        </span>
      </FileTile>

      <div
        role="progressbar"
        aria-label={copy.progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-track"
      >
        <div
          className="h-full rounded-full bg-sky transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>

      <ol aria-label={copy.rowsLabel} className="flex flex-col gap-2.5 text-body">
        {rows.map((row) => (
          <li
            key={row.key}
            data-state={row.state}
            aria-current={row.state === 'current' ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2.5',
              row.state === 'pending' ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            <RowIcon state={row.state} />
            <span className="min-w-0">
              {row.label}
              <span className="sr-only">, {copy.rowState[row.state]}</span>
            </span>
          </li>
        ))}
      </ol>

      {/* The stage, read out when it changes. The percent stays out of it. */}
      <p role="status" className="sr-only">
        {current?.label ?? ''}
      </p>

      <p className="text-[13px] text-muted-foreground">{copy.footer}</p>
    </section>
  );
}

function RowIcon({ state }: { state: RowState }) {
  if (state === 'done') {
    return (
      <Check aria-hidden="true" className="size-4 shrink-0 text-success-text" strokeWidth={2.4} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'size-4 shrink-0 rounded-full border-2',
        state === 'current'
          ? 'animate-spin border-sky border-r-transparent motion-reduce:animate-none'
          : 'border-border',
      )}
    />
  );
}
