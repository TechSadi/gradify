'use client';

import { ERROR_MESSAGES } from '@gradify/shared';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { messageOf } from '@/features/auth/formErrors';
import { ApiError } from '@/lib/api';
import { downloadFile } from '@/lib/download';

/** The session exports: the results report (PDF) and the workbook (Excel). */
export type ExportFormat = 'pdf' | 'xlsx';

const isRateLimited = (error: unknown) =>
  error instanceof ApiError && (error.code === 'RATE_LIMITED' || error.status === 429);

/**
 * `?tz=` with the teacher's time zone, so the file's times read as on their screen. Left out
 * when the browser can't tell its zone (missing, or "Etc/Unknown", which the server would refuse
 * as unknown): the server then uses UTC rather than the export failing.
 */
function zoneQuery(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone as string | undefined;
  return zone && zone !== 'Etc/Unknown' ? `?tz=${encodeURIComponent(zone)}` : '';
}

/**
 * Downloads one export of a session (docs/ARCHITECTURE.md, exports). `busy` is true while the
 * download runs; a second call in that time does nothing. Failures show a toast.
 */
export function useExport(sessionId: string, format: ExportFormat) {
  const [busy, setBusy] = useState(false);
  // Blocks a second click before React has re-rendered the disabled button.
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await downloadFile(
        `/api/sessions/${sessionId}/export.${format}${zoneQuery()}`,
        `export.${format}`,
      );
    } catch (error) {
      toast.error(isRateLimited(error) ? ERROR_MESSAGES.RATE_LIMITED : messageOf(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [sessionId, format]);

  return { busy, run };
}
