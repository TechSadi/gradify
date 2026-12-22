'use client';

import { IMPORT_CONTENT_TYPES, IMPORT_EXTENSIONS } from '@gradify/shared';
import { Check, FileUp, LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type DragEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/features/auth/FormAlert';
import { importJobPath } from '@/features/exams/examDisplay';
import { cn } from '@/lib/utils';
import { IMPORT } from './messages';
import { useUpload } from './useUpload';

/** Extensions first: some systems only filter the picker by them. */
const ACCEPT = [
  ...IMPORT_CONTENT_TYPES.map((type) => `.${IMPORT_EXTENSIONS[type]}`),
  ...IMPORT_CONTENT_TYPES,
].join(',');

const hasFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

/** Step 1 of an import (DESIGN-NOTES 2.2 row 12): drop or choose the paper, then it uploads. */
export function UploadStep({ examId }: { examId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { state, upload, retry } = useUpload(examId, (job) =>
    router.push(importJobPath(examId, job.id)),
  );
  const busy = state.status === 'uploading' || state.status === 'checking';
  const { upload: copy } = IMPORT;

  const take = (files: FileList | null | undefined) => {
    const file = files?.[0];
    if (file && !busy) void upload(file);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    // Without this the browser opens the file instead.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    if (!busy) setDragging(true);
  };
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    take(event.dataTransfer?.files);
  };

  return (
    <section aria-labelledby="upload-title" className="rounded-card border bg-card p-4 md:p-7">
      <div
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'flex flex-col items-center gap-3 rounded-card border-2 border-dashed bg-sky-soft px-4 py-10 text-center transition-colors duration-150 md:px-6 md:py-14',
          dragging ? 'border-sky' : 'border-sky-soft-border',
        )}
      >
        <span className="flex size-14 items-center justify-center rounded-card bg-card text-sky-text">
          {state.status === 'checking' ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-[26px] animate-spin"
              strokeWidth={1.8}
            />
          ) : (
            <FileUp aria-hidden="true" className="size-[26px]" strokeWidth={1.8} />
          )}
        </span>

        {/* What is happening, read out as it changes. The percent stays out of it. */}
        <div role="status" className="max-w-full min-w-0">
          {state.status === 'uploading' && (
            <p className="text-[18px] font-bold break-words">{copy.uploading(state.fileName)}</p>
          )}
          {state.status === 'checking' && <p className="text-[18px] font-bold">{copy.checking}</p>}
        </div>

        {state.status === 'uploading' && (
          <div className="flex w-full max-w-sm items-center gap-3">
            <div
              role="progressbar"
              aria-label={copy.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={state.progress}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-track"
            >
              <div
                className="h-full rounded-full bg-sky transition-[width] duration-150"
                style={{ width: `${state.progress}%` }}
              />
            </div>
            <span
              aria-hidden="true"
              className="w-10 text-right text-[13px] font-semibold text-foreground-sub tabular-nums"
            >
              {copy.percent(state.progress)}
            </span>
          </div>
        )}

        {!busy && (
          <>
            <h2 id="upload-title" className="text-[18px] font-bold">
              {dragging ? copy.dragOver : copy.title}
            </h2>
            <p className="text-body text-foreground-sub">{copy.hint}</p>
            {state.status === 'error' && (
              <div className="w-full max-w-md text-left">
                <FormAlert>{state.message}</FormAlert>
              </div>
            )}
            <div className="mt-1.5 flex flex-wrap justify-center gap-2.5">
              {state.status === 'error' && state.retry && (
                <Button type="button" onClick={retry}>
                  {copy.retry}
                </Button>
              )}
              <Button
                type="button"
                variant={state.status === 'error' && state.retry ? 'secondary' : 'primary'}
                onClick={() => input.current?.click()}
              >
                {copy.choose}
              </Button>
            </div>
          </>
        )}
        {busy && (
          <h2 id="upload-title" className="sr-only">
            {copy.title}
          </h2>
        )}

        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          className="hidden"
          onChange={(event) => {
            take(event.target.files);
            // The same file can be chosen again after a failure.
            event.target.value = '';
          }}
        />
      </div>

      <ul className="mt-5 grid gap-3.5 text-[13px] text-foreground-sub md:grid-cols-3">
        {copy.features.map((feature) => (
          <li key={feature} className="flex gap-2.5">
            <Check
              aria-hidden="true"
              className="mt-px size-4 shrink-0 text-success-text"
              strokeWidth={2.4}
            />
            {feature}
          </li>
        ))}
      </ul>
    </section>
  );
}
