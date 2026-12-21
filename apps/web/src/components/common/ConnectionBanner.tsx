'use client';

import { LoaderCircle, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Socket.IO often reconnects within a second or two: shorter drops show nothing. */
export const CONNECTION_BANNER_DELAY_MS = 3_000;

const TITLE = 'Connection lost, reconnecting…';
const RESTARTING = 'Reconnecting…';
const RETRY = 'Retry now';

interface ConnectionBannerProps {
  connected: boolean;
  /**
   * Shows a quiet "Reconnecting…" at once instead: the server is restarting
   * (lib/useConnection.ts), or the live view is asking for its state again.
   */
  restarting?: boolean;
  /** A line under the title, such as why there is nothing to worry about. */
  detail?: string;
  /** Shows "Retry now", which tries to connect without waiting for the next attempt. */
  onRetry?: () => void;
  delayMs?: number;
  className?: string;
}

/**
 * "Connection lost, reconnecting…" once the socket has been down for 3 s (docs/ARCHITECTURE.md,
 * Web client). The status region is always there, so screen readers announce the message.
 */
export function ConnectionBanner({
  connected,
  restarting = false,
  detail,
  onRetry,
  delayMs = CONNECTION_BANNER_DELAY_MS,
  className,
}: ConnectionBannerProps) {
  const [isLate, setIsLate] = useState(false);

  // Also runs during a restart, so the full banner follows at once if that takes too long.
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setIsLate(true), delayMs);
    return () => {
      clearTimeout(timer);
      setIsLate(false);
    };
  }, [connected, delayMs]);

  const isLost = !restarting && isLate && !connected;
  const isShown = restarting || isLost;
  return (
    <div className={isShown ? className : undefined}>
      <div
        className={cn(
          isShown && 'flex flex-wrap items-center gap-3 rounded-option px-4 text-body',
          restarting && 'border bg-surface py-2 text-foreground-sub',
          isLost && 'bg-info-soft py-3 text-info-text',
        )}
      >
        <div role="status" className="min-w-0 flex-[1_1_240px]">
          {restarting && (
            <p className="flex items-center gap-2 font-medium">
              <LoaderCircle
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
              />
              {RESTARTING}
            </p>
          )}
          {isLost && (
            <div className="flex items-start gap-3">
              <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <p className="min-w-0 break-words">
                <span className="font-bold">{TITLE}</span>
                {detail && <span className="block font-medium">{detail}</span>}
              </p>
            </div>
          )}
        </div>
        {isLost && onRetry && (
          <Button variant="secondary" onClick={onRetry} className="h-11 w-full sm:w-auto md:h-11">
            {RETRY}
          </Button>
        )}
      </div>
    </div>
  );
}
