'use client';

import type { MonitoringLevel } from '@gradify/shared';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { AppSocket } from '@/lib/socket';
import { STUDENT_EXAM } from '../messages';
import { readJson, UNSUPPORTED_KEY, writeJson } from '../storage';
import { blockClipboard } from './blockClipboard';
import { IntegrityQueue } from './integrityQueue';
import { watchPage } from './watchPage';

/** One toast, however often the student tries. */
const COPY_TOAST_ID = 'copy-paste-off';

interface UseMonitoringOptions {
  attemptId: string;
  /** The session's level. Read once: publishing locks it. */
  level: MonitoringLevel;
  /** The exam is running: not paused, not being submitted, not over. */
  isActive: boolean;
  /** Submitted, or continued on another device: nothing is blocked any more. */
  isOver: boolean;
  socket: AppSocket | null;
  /** Sends the waiting answers (useAnswer). */
  settle: () => Promise<boolean>;
  /** The server says the attempt is submitted. */
  onFinalized: () => void;
}

/**
 * Browser monitoring of the exam page (docs/ARCHITECTURE.md, Monitoring). With Off it listens to
 * nothing, sends nothing and blocks nothing.
 */
export function useMonitoring({
  attemptId,
  level,
  isActive,
  isOver,
  socket,
  settle,
  onFinalized,
}: UseMonitoringOptions) {
  const [queue] = useState(() =>
    level === 'off' ? null : new IntegrityQueue(attemptId, settle, onFinalized),
  );

  // Before attach, so a paused exam sends nothing on the first connection.
  useEffect(() => queue?.setHeld(!isActive), [queue, isActive]);
  useEffect(() => queue?.attach(socket), [queue, socket]);

  useEffect(() => {
    if (!queue || !isActive) return;
    return watchPage(queue, level === 'strict');
  }, [queue, isActive, level]);

  // Still blocked while paused or submitting, when it isn't recorded.
  useEffect(() => {
    if (!queue || isOver) return;
    if (!isActive) return blockClipboard();
    return blockClipboard((type, at, isRepeat) => {
      if (type !== 'context_menu_blocked') {
        toast(STUDENT_EXAM.monitoring.copyOff, { id: COPY_TOAST_ID });
      }
      if (!isRepeat) queue.record(type, at);
    });
  }, [queue, isActive, isOver]);

  /** Strict without full screen: told to the server once per attempt. */
  const reportUnsupported = useCallback(() => {
    if (!queue || readJson(UNSUPPORTED_KEY(attemptId)) === true) return;
    writeJson(UNSUPPORTED_KEY(attemptId), true);
    queue.record('fullscreen_unsupported', Date.now());
  }, [queue, attemptId]);

  /** The exam is over (`attempt`), or goes on in another tab or device (`own`). */
  const stop = useCallback((scope: 'attempt' | 'own') => queue?.stop(scope), [queue]);

  return { reportUnsupported, stop };
}
