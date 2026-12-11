import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Avatar } from '@/components/common/Avatar';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import type { ShellTeacher } from './types';

/** Phones only. Wider screens have the Sidebar and PageHeader. */
export function TopBar({ teacher }: { teacher: ShellTeacher }) {
  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-2.5 border-b border-sidebar-border bg-sidebar px-4 py-1.5 md:hidden">
      <Link href="/dashboard" className="flex min-h-11 items-center">
        <Logo size={28} variant="onDark" />
      </Link>
      <div className="flex items-center gap-2">
        <ThemeToggle variant="onNavy" />
        <Avatar {...teacher} className="size-[34px]" />
      </div>
    </header>
  );
}
