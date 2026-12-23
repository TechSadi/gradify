import {
  type CreateImportRequest,
  importAddToExamResultSchema,
  importApproveAllResultSchema,
  importDraftListSchema,
  type ImportDraftUpdate,
  type ImportDraftView,
  importDraftViewSchema,
  type ImportJobView,
  importJobViewSchema,
  importPageUrlSchema,
  type ImportUploadUrlRequest,
  importUploadUrlResponseSchema,
} from '@gradify/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { markExamStale } from '@/features/exams/api';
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
    onSuccess: (job) => {
      client.setQueryData(importJobKey(jobId), job);
      // The server deleted the untouched drafts and the new run makes its own: never show the
      // old list, even before useImportUpdates refetches on its socket's connect.
      void client.invalidateQueries({ queryKey: importDraftsKey(jobId) });
    },
    // Refused (already retried, or no longer failed): show the job as it is now.
    onError: () => void client.invalidateQueries({ queryKey: importJobKey(jobId) }),
  });
}

// Review (step 4.5). No polling: the drafts change only through this page.

export const importDraftsKey = (jobId: string) => ['imports', jobId, 'drafts'] as const;
export const importPageKey = (jobId: string, page: number) =>
  ['imports', jobId, 'pages', page] as const;

/** The drafts in order (page, then position). Removed drafts are never listed. */
export const useImportDrafts = (jobId: string) =>
  useQuery({
    queryKey: importDraftsKey(jobId),
    queryFn: ({ signal }) =>
      api(`/api/imports/${jobId}/drafts`, { schema: importDraftListSchema, signal }),
    select: ({ drafts }) => drafts,
  });

/** The signed page URL lasts 10 minutes: fetched again a little before that. */
const PAGE_URL_STALE_MS = 8 * 60 * 1000;

/** A short-lived signed URL of one page's picture, fetched when the page is shown. */
export const useImportPage = (jobId: string, page: number, enabled: boolean) =>
  useQuery({
    queryKey: importPageKey(jobId, page),
    queryFn: ({ signal }) =>
      api(`/api/imports/${jobId}/pages/${page}`, { schema: importPageUrlSchema, signal }),
    enabled,
    staleTime: PAGE_URL_STALE_MS,
    gcTime: PAGE_URL_STALE_MS,
  });

type DraftList = { drafts: ImportDraftView[] };

function setDrafts(
  client: QueryClient,
  jobId: string,
  update: (drafts: ImportDraftView[]) => ImportDraftView[],
): void {
  client.setQueryData<DraftList>(importDraftsKey(jobId), (list) =>
    list ? { drafts: update(list.drafts) } : list,
  );
}

const replaceDraft = (client: QueryClient, jobId: string, draft: ImportDraftView) =>
  setDrafts(client, jobId, (drafts) => drafts.map((d) => (d.id === draft.id ? draft : d)));

/** The calls a draft card and the footer make. Each one writes its answer into the cache. */
export function useDraftActions(jobId: string) {
  const client = useQueryClient();
  const base = `/api/imports/${jobId}/drafts`;
  return {
    update: async (draftId: string, body: ImportDraftUpdate) => {
      const draft = await api(`${base}/${draftId}`, {
        method: 'PATCH',
        body,
        schema: importDraftViewSchema,
      });
      replaceDraft(client, jobId, draft);
      return draft;
    },
    approve: async (draftId: string) => {
      const draft = await api(`${base}/${draftId}/approve`, {
        method: 'POST',
        schema: importDraftViewSchema,
      });
      replaceDraft(client, jobId, draft);
      return draft;
    },
    remove: async (draftId: string) => {
      await api(`${base}/${draftId}`, { method: 'DELETE' });
      setDrafts(client, jobId, (drafts) => drafts.filter((d) => d.id !== draftId));
    },
    approveAll: async () => {
      const result = await api(`${base}/approve-all`, {
        method: 'POST',
        schema: importApproveAllResultSchema,
      });
      client.setQueryData<DraftList>(importDraftsKey(jobId), { drafts: result.drafts });
      return result;
    },
  };
}

/** Adds the approved drafts to the exam; the job is then done. */
export function useAddToExam(jobId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api(`/api/imports/${jobId}/add-to-exam`, {
        method: 'POST',
        schema: importAddToExamResultSchema,
      }),
    onSuccess: ({ examId }) => {
      // The builder loads the exam again with its new questions.
      markExamStale(client, examId);
      void client.invalidateQueries({ queryKey: importJobKey(jobId), exact: true });
    },
  });
}
