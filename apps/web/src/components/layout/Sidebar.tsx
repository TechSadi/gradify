'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Logo } from '@/components/brand/Logo';
import { Avatar } from '@/components/common/Avatar';
import { UsageMeter } from '@/components/common/UsageMeter';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SHOW_PLANS } from '@/lib/features';
import { cn } from '@/lib/utils';
import { AccountMenu } from './AccountMenu';
import { activeItem, NAV_ITEMS } from './navigation';
import type { ShellTeacher } from './types';

interface SidebarProps {
  teacher: ShellTeacher;
  /** Attempts this month, for the plan meter (SHOW_PLANS). */
  attempts: { used: number; limit: number };
  onSignOut: () => void;
}

/** Full width from 1024 px, icons only from 768 px, hidden on phones (MobileTabBar). */
export function Sidebar({ teacher, attempts, onSignOut }: SidebarProps) {
  const active = activeItem(usePathname());
  return (
    <aside
      aria-label="Sidebar"
      className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar px-2.5 py-[22px] text-sidebar-foreground md:flex lg:w-60 lg:px-3.5"
    >
      <Link
        href="/dashboard"
        className="mb-6 flex w-fit rounded-segment p-0.5 max-lg:mx-auto lg:ml-2"
      >
        {/* The rail has room for the tile only; the name stays for screen readers. */}
        <Logo
          size={30}
          variant="onDark"
          className="max-lg:gap-0! max-lg:[&>span:last-child]:sr-only"
        />
      </Link>

      <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.12em] text-sidebar-muted uppercase max-lg:hidden">
        Workspace
      </p>
      <nav aria-label="Main">
        <ul className="flex flex-col gap-0.5">
          {NAV_ITEMS.map((item) => (
            <li key={item.href}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    href={item.href}
                    aria-current={item === active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-3 rounded-segment px-3 py-[9px] text-body leading-[18px] transition-colors duration-150 focus-visible:-outline-offset-2 max-lg:h-11 max-lg:justify-center max-lg:px-0',
                      item === active
                        ? 'bg-sidebar-active font-semibold text-sidebar-active-foreground'
                        : 'text-sidebar-sub hover:bg-sidebar-active/50 hover:text-sidebar-foreground',
                    )}
                  >
                    <item.icon
                      aria-hidden="true"
                      className="size-[18px] shrink-0"
                      strokeWidth={1.8}
                    />
                    <span className="max-lg:sr-only">{item.label}</span>
                  </Link>
                </TooltipTrigger>
                <TooltipContent side="right" className="lg:hidden">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            </li>
          ))}
        </ul>
      </nav>

      {SHOW_PLANS && (
        <div className="mt-auto pt-6 max-lg:hidden">
          <UsageMeter
            variant="compact"
            label="Free plan"
            used={attempts.used}
            limit={attempts.limit}
            unit="attempts this month"
          />
        </div>
      )}
      {/* The first block with mt-auto sits at the bottom, with the rest under it. */}
      <div className={cn('pt-3.5', SHOW_PLANS ? 'max-lg:mt-auto' : 'mt-auto')}>
        <AccountMenu teacher={teacher} onSignOut={onSignOut} side="top" align="start">
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-2.5 rounded-segment text-left transition-colors duration-150 hover:bg-sidebar-active/50 focus-visible:-outline-offset-2 max-lg:justify-center lg:px-2 lg:py-1.5"
          >
            <Avatar {...teacher} isDecorative />
            {/* Named by its content: an aria-label must hold the visible text (WCAG 2.5.3). */}
            <span className="sr-only">Account menu, {teacher.name}</span>
            <span aria-hidden="true" className="min-w-0 text-[13px] leading-normal max-lg:hidden">
              <span className="block truncate font-semibold">{teacher.name}</span>
              {teacher.title && (
                <span className="block truncate text-[12px] text-sidebar-muted">
                  {teacher.title}
                </span>
              )}
            </span>
          </button>
        </AccountMenu>
      </div>
    </aside>
  );
}
