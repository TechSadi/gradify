import {
  type CreateImportRequest,
  type ImportJobView,
  importJobViewSchema,
  type ImportUploadUrlRequest,
  importUploadUrlResponseSchema,
} from '@gradify/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

export const importJobKey = (jobId: string) => ['imports', jobId] as const;

/**
 * One import job. No polling (CLAUDE.md, free-tier rules): while it runs, useImportUpdates writes
 * the socket's progress into this cache and fetches it again on every (re)connect.
 */
export const useImportJob = (jobId: string) =>
  useQuery({
    queryKey: importJobKey(jobId),
    queryFn: ({ signal }) => api(`/api/imports/${jobId}`, { schema: importJobViewSchema, signal }),
  });

/** Changes the cached job, if there is one. */
export function updateImportJob(
  client: QueryClient,
  jobId: string,
  update: (job: ImportJobView) => ImportJobView,
): void {
  client.setQueryData<ImportJobView>(importJobKey(jobId), (job) => (job ? update(job) : job));
}

/** Retry a failed import (allowed once): the job goes back in the queue. */
export function useRetryImport(jobId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api(`/api/imports/${jobId}/retry`, { method: 'POST', schema: importJobViewSchema }),
    onSuccess: (job) => client.setQueryData(importJobKey(jobId), job),
    // Refused (already retried, or no longer failed): show the job as it is now.
    onError: () => void client.invalidateQueries({ queryKey: importJobKey(jobId) }),
  });
}
