'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { activeItem, NAV_ITEMS } from './navigation';

/** Phones only. The Sidebar replaces it from 768 px. */
export function MobileTabBar() {
  const active = activeItem(usePathname());
  return (
    <nav
      aria-label="Main"
      className="sticky bottom-0 z-20 border-t bg-card px-1.5 pb-[max(6px,env(safe-area-inset-bottom))] md:hidden"
    >
      <ul className="flex">
        {NAV_ITEMS.map((item) => {
          const { label, icon: Icon } = item.tab ?? item;
          return (
            <li key={item.href} className="min-w-0 flex-1">
              <Link
                href={item.href}
                aria-current={item === active ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 flex-col items-center gap-[3px] pt-2 pb-1.5 text-[11px] leading-normal focus-visible:-outline-offset-2',
                  item === active ? 'font-bold text-sky-text' : 'font-medium text-muted-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-5" strokeWidth={1.8} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
