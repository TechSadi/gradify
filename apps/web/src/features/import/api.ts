import {
  type CreateImportRequest,
  importJobViewSchema,
  type ImportUploadUrlRequest,
  importUploadUrlResponseSchema,
} from '@gradify/shared';
import { api } from '@/lib/api';

/** Step 1: a short-lived URL to PUT the file to, straight to storage. */
export const requestUploadUrl = (body: ImportUploadUrlRequest, signal?: AbortSignal) =>
  api('/api/imports/upload-url', {
    method: 'POST',
    body,
    schema: importUploadUrlResponseSchema,
    ...(signal ? { signal } : {}),
  });

/** Step 3, after the PUT: the API checks the file and queues the import. */
export const createImport = (body: CreateImportRequest, signal?: AbortSignal) =>
  api('/api/imports', {
    method: 'POST',
    body,
    schema: importJobViewSchema,
    ...(signal ? { signal } : {}),
  });
