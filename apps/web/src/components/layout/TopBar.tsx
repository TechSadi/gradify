'use client';

import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Avatar } from '@/components/common/Avatar';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { AccountMenu } from './AccountMenu';
import type { ShellTeacher } from './types';

interface TopBarProps {
  teacher: ShellTeacher;
  onSignOut: () => void;
}

/** Phones only. Wider screens have the Sidebar and PageHeader. */
export function TopBar({ teacher, onSignOut }: TopBarProps) {
  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-2.5 border-b border-sidebar-border bg-sidebar px-4 py-1.5 md:hidden">
      <Link href="/dashboard" className="flex min-h-11 items-center">
        <Logo size={28} variant="onDark" />
      </Link>
      <div className="flex items-center gap-2">
        <ThemeToggle variant="onNavy" />
        <AccountMenu teacher={teacher} onSignOut={onSignOut}>
          <button type="button" className="flex size-11 items-center justify-center rounded-full">
            {/* Named by its content: an aria-label must hold the visible initials (WCAG 2.5.3). */}
            <span className="sr-only">Account menu, {teacher.name}</span>
            <Avatar {...teacher} isDecorative className="size-[34px]" />
          </button>
        </AccountMenu>
      </div>
    </header>
  );
}
