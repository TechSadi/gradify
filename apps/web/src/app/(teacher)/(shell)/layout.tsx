'use client';

import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { MobileTabBar } from '@/components/layout/MobileTabBar';
import { Sidebar } from '@/components/layout/Sidebar';
import { SkipLink } from '@/components/layout/SkipLink';
import { TopBar } from '@/components/layout/TopBar';
import { SIGN_OUT_FAILED } from '@/lib/auth/AuthProvider';
import { toShellTeacher } from '@/lib/auth/teacherDisplay';
import { useAuth } from '@/lib/auth/useAuth';
import { SAMPLE_ATTEMPTS } from '../sampleTeacher';

/** The app shell (docs/design/DESIGN-NOTES.md section 4.2). RequireTeacher renders it signed in. */
export default function ShellLayout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  if (!user) return null;
  const teacher = toShellTeacher(user);
  const onSignOut = () => void signOut().catch(() => toast.error(SIGN_OUT_FAILED));

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <SkipLink />
      <TopBar teacher={teacher} onSignOut={onSignOut} />
      <Sidebar teacher={teacher} attempts={SAMPLE_ATTEMPTS} onSignOut={onSignOut} />
      <main
        id="main"
        tabIndex={-1}
        className="min-w-0 flex-1 px-4 pt-4 pb-6 outline-none md:px-8 md:pt-[30px] md:pb-14 lg:px-11"
      >
        {children}
      </main>
      <MobileTabBar />
    </div>
  );
}
