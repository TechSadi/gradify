'use client';

import { type ImportProgress, SERVER_EVENTS, type ServerEventPayloads } from '@gradify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { createSocket } from '@/lib/socket';
import { importJobKey, updateImportJob } from './api';

type ImportDone = ServerEventPayloads['import:done'];

/**
 * Keeps one import job live while it is queued or processing (`enabled`), with no polling
 * (CLAUDE.md, free-tier rules). `import:progress` and `import:done` for this job, sent to the
 * teacher's room (SOCKET-EVENTS.md), go straight into the query cache. Every connect fetches the
 * job again: an event may have been sent before the socket joined, or while it was away.
 */
export function useImportUpdates(jobId: string, enabled: boolean): void {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const app = createSocket({ kind: 'teacher' });
    const refetch = () => void client.invalidateQueries({ queryKey: importJobKey(jobId) });

    const onProgress = (event: ImportProgress) => {
      if (event.jobId !== jobId) return;
      updateImportJob(client, jobId, (job) => {
        // A late progress event never undoes the end of the job.
        if (job.status !== 'queued' && job.status !== 'processing') return job;
        return {
          ...job,
          status: 'processing',
          stage: event.stage,
          progress: event.progress,
          pageCount: event.pageCount ?? job.pageCount,
          scanned: job.scanned || event.stage === 'ocr',
        };
      });
    };
    const onDone = (event: ImportDone) => {
      if (event.jobId !== jobId) return;
      updateImportJob(client, jobId, (job) =>
        event.status === 'review'
          ? {
              ...job,
              status: 'review',
              progress: 100,
              draftCount: event.draftCount ?? job.draftCount,
              needsAttention: event.needsAttention ?? job.needsAttention,
            }
          : { ...job, status: 'failed', errorCode: event.error ?? 'IMPORT_FAILED' },
      );
      // The rest (canRetry, the page lists) comes from the API.
      refetch();
    };

    app.socket.on(SERVER_EVENTS.IMPORT_PROGRESS, onProgress);
    app.socket.on(SERVER_EVENTS.IMPORT_DONE, onDone);
    app.socket.on('connect', refetch);
    return () => {
      app.socket.off(SERVER_EVENTS.IMPORT_PROGRESS, onProgress);
      app.socket.off(SERVER_EVENTS.IMPORT_DONE, onDone);
      app.socket.off('connect', refetch);
      app.close();
    };
  }, [client, jobId, enabled]);
}
