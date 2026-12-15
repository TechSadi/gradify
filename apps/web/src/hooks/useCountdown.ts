'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Seconds left until something is allowed again, such as "Resend in 0:42". Starts running
 * on mount; `restart(ms)` starts it again. Ticks only while counting: nothing runs at 0.
 */
export function useCountdown(initialMs: number) {
  const [availableAt, setAvailableAt] = useState(() => Date.now() + initialMs);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((availableAt - now) / 1000));

  useEffect(() => {
    if (left === 0) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [left]);

  const restart = useCallback((ms: number) => {
    const at = Date.now();
    setNow(at);
    setAvailableAt(at + ms);
  }, []);

  return { left, label: formatMinutes(left), restart };
}

/** 42 → "0:42", 1800 → "30:00". */
export const formatMinutes = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
