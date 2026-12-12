'use client';

import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ShellTeacher } from './types';

interface AccountMenuProps {
  teacher: ShellTeacher;
  onSignOut: () => void;
  /** The trigger: a button. */
  children: ReactNode;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
}

/** The teacher's name and email, and Sign out. Opened from the TopBar and the Sidebar. */
export function AccountMenu({
  teacher,
  onSignOut,
  children,
  side = 'bottom',
  align = 'end',
}: AccountMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="w-64 max-w-[calc(100vw-16px)]">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate text-body font-semibold text-foreground">{teacher.name}</span>
          <span className="truncate">{teacher.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
