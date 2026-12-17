'use client';

import type { ExamDetailDTO } from '@gradify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { markExamStale } from '@/features/exams/api';
import { BuilderStore } from './builderStore';

/**
 * The store of one opened exam, and the moments when it must save without waiting: the tab is
 * hidden, the page closes or refreshes, the teacher goes to another screen, or the connection
 * comes back.
 */
export function useBuilder(exam: ExamDetailDTO, onConflict: () => void) {
  const client = useQueryClient();
  const [store] = useState(
    () =>
      new BuilderStore(exam, {
        onSaved: () => markExamStale(client, exam.id),
        onConflict,
      }),
  );
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);

  useEffect(() => {
    store.open();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void store.flush();
    };
    const onPageHide = () => store.sendNow();
    const onOnline = () => void store.flush();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      store.close();
    };
  }, [store]);

  const hasFailed = state.save === 'failed';
  useEffect(() => {
    if (!hasFailed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasFailed]);

  return { store, ...state };
}
