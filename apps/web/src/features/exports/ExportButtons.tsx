'use client';

import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { EXPORTS } from './messages';
import { useExport } from './useExport';

/**
 * The two looks of the mockups: Results has a bordered Export PDF next to a primary Export
 * Excel pill (tpl-Results); Student submissions has two bordered pills (tpl-Submission).
 */
type Look = 'accent' | 'plain';

interface ExportButtonsProps {
  sessionId: string;
  look?: Look;
}

interface ExportButtonProps {
  busy: boolean;
  onClick: () => void;
  variant: 'primary' | 'secondary';
  className?: string;
  children: ReactNode;
}

/** One export button: disabled, marked busy and showing a spinner while its file downloads. */
function ExportButton({ busy, onClick, variant, className, children }: ExportButtonProps) {
  return (
    <Button
      variant={variant}
      size="sm"
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      className={className}
    >
      {busy && (
        <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      )}
      {children}
    </Button>
  );
}

/**
 * Export PDF (the results report) and Export Excel (the workbook) for one session
 * (docs/ARCHITECTURE.md, exports). Each button has its own busy state.
 */
export function ExportButtons({ sessionId, look = 'accent' }: ExportButtonsProps) {
  const pdf = useExport(sessionId, 'pdf');
  const excel = useExport(sessionId, 'xlsx');

  return (
    <>
      <ExportButton
        variant="secondary"
        busy={pdf.busy}
        onClick={() => void pdf.run()}
        className={cn(look === 'accent' && 'rounded-[10px] text-body')}
      >
        {EXPORTS.pdf}
      </ExportButton>
      <ExportButton
        variant={look === 'accent' ? 'primary' : 'secondary'}
        busy={excel.busy}
        onClick={() => void excel.run()}
        className={cn(look === 'accent' && 'text-body')}
      >
        {EXPORTS.excel}
      </ExportButton>
    </>
  );
}
