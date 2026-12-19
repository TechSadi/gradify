'use client';

import { useCallback, useState } from 'react';
import { FLAGS_KEY, readJson, writeJson } from './storage';

/** "Flag for review" lives in this tab only (docs/ARCHITECTURE.md, Autosave). */
export function useFlags(attemptId: string) {
  const [flagged, setFlagged] = useState<ReadonlySet<string>>(() => {
    const stored = readJson(FLAGS_KEY(attemptId));
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : []);
  });

  const setFlag = useCallback(
    (questionId: string, isFlagged: boolean) => {
      setFlagged((all) => {
        const next = new Set(all);
        if (isFlagged) next.add(questionId);
        else next.delete(questionId);
        writeJson(FLAGS_KEY(attemptId), [...next]);
        return next;
      });
    },
    [attemptId],
  );

  return [flagged, setFlag] as const;
}
