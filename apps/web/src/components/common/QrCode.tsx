import { QRCodeSVG } from 'qrcode.react';
import { cn } from '@/lib/utils';

interface QrCodeProps {
  /** What the code opens, such as the session's join link. */
  value: string;
  /** Read out instead of the code, such as "QR code to join". */
  label: string;
  /** Sizes the code itself; the white panel adds a little around it. */
  className?: string;
}

/**
 * A QR code (DESIGN-NOTES section 6): dark modules (--qr-module) on white with a quiet zone of
 * 4 modules, in both themes, so every phone camera can read it.
 */
export function QrCode({ value, label, className }: QrCodeProps) {
  return (
    <div
      role="img"
      aria-label={label}
      className="w-fit shrink-0 rounded-panel border bg-[var(--qr-ground)] p-1.5"
    >
      <QRCodeSVG
        value={value}
        marginSize={4}
        level="M"
        fgColor="currentColor"
        bgColor="transparent"
        aria-hidden="true"
        className={cn('block size-[240px] text-[color:var(--qr-module)]', className)}
      />
    </div>
  );
}
