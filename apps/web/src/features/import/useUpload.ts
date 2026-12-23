import {
  IMPORT_MAX_BYTES,
  type ImportContentType,
  importContentTypeOf,
  type ImportJobView,
  MAX_IMPORT_FILE_NAME_LENGTH,
} from '@gradify/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { ApiError, NetworkError } from '@/lib/api';
import { formatRetryIn } from '@/lib/format';
import { createImport, requestUploadUrl } from './api';
import { IMPORT } from './messages';

export type UploadState =
  | { status: 'idle' }
  | { status: 'uploading'; fileName: string; progress: number }
  /** The file is in storage; the API is checking it, then the job page opens. */
  | { status: 'checking'; fileName: string }
  /**
   * `retry` when the same file may work a second time (connection, storage); not when the file
   * itself or a limit is the problem.
   */
  | { status: 'error'; message: string; retry: boolean };

/** The type to upload the file as, or null when the browser can tell it is the wrong file. */
export function checkFile(file: File): ImportContentType | null {
  const type = importContentTypeOf(file.name);
  if (!type) return null;
  // Some systems give no type; the API reads the first bytes anyway.
  if (file.type && file.type !== type) return null;
  if (file.size < 1 || file.size > IMPORT_MAX_BYTES) return null;
  if (file.name.trim().length > MAX_IMPORT_FILE_NAME_LENGTH) return null;
  return type;
}

/** The PUT to storage did not finish: offline, refused, or the link ran out. */
class UploadFailed extends Error {}

/**
 * PUTs the file to the presigned URL with exactly the signed headers. XMLHttpRequest, for the
 * upload progress. No credentials: the request goes to storage, not to the API.
 */
function putFile(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.withCredentials = false;
    for (const [name, value] of Object.entries(headers)) {
      // The browser sets Content-Length from the body, and refuses it here.
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadFailed());
    xhr.onerror = () => reject(new UploadFailed());
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

function failureOf(error: unknown): UploadState {
  if (error instanceof UploadFailed || error instanceof NetworkError) {
    return { status: 'error', message: IMPORT.upload.failed, retry: true };
  }
  if (error instanceof ApiError && error.code === 'IMPORT_FILE_INVALID') {
    return { status: 'error', message: IMPORT.upload.invalid, retry: false };
  }
  if (error instanceof ApiError && error.code === 'LIMIT_REACHED') {
    return { status: 'error', message: error.message, retry: false };
  }
  // Trying again at once would be refused too, so say when instead of offering it.
  if (error instanceof ApiError && error.code === 'RATE_LIMITED') {
    const wait = error.retryAfterSec ? ` ${formatRetryIn(error.retryAfterSec)}` : '';
    return { status: 'error', message: `${messageOf(error)}${wait}`, retry: false };
  }
  return { status: 'error', message: messageOf(error), retry: true };
}

/**
 * Upload URL from the API → PUT straight to storage → the API checks the file and records the
 * import (docs/ARCHITECTURE.md, Import and OCR pipeline). Stops when the component goes away.
 */
export function useUpload(examId: string, onUploaded: (job: ImportJobView) => void) {
  const [state, setState] = useState<UploadState>({ status: 'idle' });
  const controller = useRef<AbortController | null>(null);
  const lastFile = useRef<File | null>(null);
  const done = useRef(onUploaded);
  useEffect(() => {
    done.current = onUploaded;
  });
  useEffect(() => () => controller.current?.abort(), []);

  const upload = useCallback(
    async (file: File) => {
      const contentType = checkFile(file);
      if (!contentType) {
        setState({ status: 'error', message: IMPORT.upload.invalid, retry: false });
        return;
      }
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      const { signal } = current;
      lastFile.current = file;
      const fileName = file.name.trim();
      setState({ status: 'uploading', fileName, progress: 0 });
      try {
        const target = await requestUploadUrl(
          { examId, fileName, contentType, size: file.size },
          signal,
        );
        await putFile(
          target.url,
          target.headers,
          file,
          (progress) => {
            if (!signal.aborted) setState({ status: 'uploading', fileName, progress });
          },
          signal,
        );
        if (signal.aborted) return;
        setState({ status: 'checking', fileName });
        const job = await createImport({ examId, key: target.key, name: fileName }, signal);
        if (!signal.aborted) done.current(job);
      } catch (error) {
        if (isAbort(error) || signal.aborted) return;
        setState(failureOf(error));
      }
    },
    [examId],
  );

  const retry = useCallback(() => {
    if (lastFile.current) void upload(lastFile.current);
  }, [upload]);

  return { state, upload, retry };
}
