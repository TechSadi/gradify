'use client';

import { ERROR_MESSAGES } from '@gradify/shared';
import { LoaderCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { ApiError } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { cn } from '@/lib/utils';
import { EXPORTS } from './messages';

/**
 * The two looks of the mockups: Results has a bordered Export PDF next to a primary Export
 * Excel pill (tpl-Results); Student submissions has two bordered pills (tpl-Submission).
 */
type Look = 'accent' | 'plain';

interface ExportButtonsProps {
  sessionId: string;
  look?: Look;
}

const isRateLimited = (error: unknown) =>
  error instanceof ApiError && (error.code === 'RATE_LIMITED' || error.status === 429);

/** The teacher's time zone, so the workbook's times read as on their screen. */
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Export PDF (step 5.5, disabled until then) and Export Excel, which downloads the session's
 * workbook (docs/ARCHITECTURE.md, exports).
 */
export function ExportButtons({ sessionId, look = 'accent' }: ExportButtonsProps) {
  const [busy, setBusy] = useState(false);
  // Blocks a second click before React has re-rendered the disabled button.
  const running = useRef(false);

  const exportExcel = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await downloadFile(
        `/api/sessions/${sessionId}/export.xlsx?tz=${encodeURIComponent(timeZone())}`,
      );
    } catch (error) {
      toast.error(isRateLimited(error) ? ERROR_MESSAGES.RATE_LIMITED : messageOf(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled
        className={cn(look === 'accent' && 'rounded-[10px] text-body')}
      >
        {EXPORTS.pdf}
      </Button>
      <Button
        variant={look === 'accent' ? 'primary' : 'secondary'}
        size="sm"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void exportExcel()}
        className={cn(look === 'accent' && 'text-body')}
      >
        {busy && (
          <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
        )}
        {EXPORTS.excel}
      </Button>
    </>
  );
}
