'use client';

import { WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Socket.IO often reconnects within a second or two: shorter drops show nothing. */
export const CONNECTION_BANNER_DELAY_MS = 3_000;

const TITLE = 'Connection lost, reconnecting…';

interface ConnectionBannerProps {
  connected: boolean;
  /** A line under the title, such as why there is nothing to worry about. */
  detail?: string;
  delayMs?: number;
  className?: string;
}

/**
 * "Connection lost, reconnecting…" once the socket has been down for 3 s (docs/ARCHITECTURE.md,
 * Web client). The status region is always there, so screen readers announce the message.
 */
export function ConnectionBanner({
  connected,
  detail,
  delayMs = CONNECTION_BANNER_DELAY_MS,
  className,
}: ConnectionBannerProps) {
  const [isLate, setIsLate] = useState(false);

  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setIsLate(true), delayMs);
    return () => {
      clearTimeout(timer);
      setIsLate(false);
    };
  }, [connected, delayMs]);

  const isShown = isLate && !connected;
  return (
    <div role="status" className={isShown ? className : 'contents'}>
      {isShown && (
        <div className="flex items-start gap-3 rounded-option bg-info-soft px-4 py-3 text-body text-info-text">
          <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 break-words">
            <span className="font-bold">{TITLE}</span>
            {detail && <span className="block font-medium">{detail}</span>}
          </p>
        </div>
      )}
    </div>
  );
}
