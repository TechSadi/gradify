'use client';

import type { ReactNode } from 'react';
import { RequireTeacher } from '@/lib/auth/RequireTeacher';
import { ThemeSync } from '@/lib/auth/ThemeSync';
import { useAuth } from '@/lib/auth/useAuth';

/** Every teacher page, with or without the app shell, needs a signed-in teacher. */
export default function TeacherLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return (
    <RequireTeacher>
      {user && <ThemeSync user={user} />}
      {children}
    </RequireTeacher>
  );
}
