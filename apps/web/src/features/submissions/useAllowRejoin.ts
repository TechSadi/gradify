'use client';

import { CLIENT_EVENTS } from '@gradify/shared';
import { useCallback, useEffect, useRef } from 'react';
import { messageOf } from '@/features/auth/formErrors';
import { LIVE } from '@/features/live/messages';
import type { AllowRejoinResult } from '@/features/live/useLiveSession';
import { AckTimeoutError, type AppSocket, createSocket } from '@/lib/socket';

/**
 * "Let them continue on another device" from the submissions page (participant:allow-rejoin,
 * docs/SOCKET-EVENTS.md). The socket opens on first use, not with the page, and closes when the
 * page goes. A command with no ack in time resolves with "That didn't go through. Try again."
 */
export function useAllowRejoin(sessionId: string) {
  const appRef = useRef<AppSocket | null>(null);

  useEffect(
    () => () => {
      appRef.current?.close();
      appRef.current = null;
    },
    [],
  );

  return useCallback(
    async (participantId: string): Promise<AllowRejoinResult> => {
      appRef.current ??= createSocket({ kind: 'teacher' });
      try {
        const ack = await appRef.current.emitWithAck(CLIENT_EVENTS.PARTICIPANT_ALLOW_REJOIN, {
          sessionId,
          participantId,
        });
        return ack.ok
          ? { ok: true, until: ack.data.until }
          : { ok: false, error: ack.error.message };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof AckTimeoutError ? LIVE.commandTimeout : messageOf(error),
        };
      }
    },
    [sessionId],
  );
}
