import type { ReactNode } from 'react';
import { RequireTeacher } from '@/lib/auth/RequireTeacher';

/** Every teacher page, with or without the app shell, needs a signed-in teacher. */
export default function TeacherLayout({ children }: { children: ReactNode }) {
  return <RequireTeacher>{children}</RequireTeacher>;
}
