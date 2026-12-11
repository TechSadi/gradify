import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';

interface StageProps {
  /** Puts a "Home" link on the left and the logo in the middle, as on the join page. */
  homeLink?: boolean;
  children: ReactNode;
}

/** Full-screen navy page around one centred card. */
export function Stage({ homeLink = false, children }: StageProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-navbar">
      <header className="flex items-center justify-between px-4 py-3.5 md:px-7 md:py-[18px]">
        {homeLink && (
          <div className="flex-1">
            <Link
              href="/"
              className="flex min-h-11 w-fit items-center gap-2 text-body font-semibold text-navbar-sub hover:text-primary-foreground"
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
              Home
            </Link>
          </div>
        )}
        <Logo variant="onDark" />
        <div className={homeLink ? 'flex flex-1 justify-end' : undefined}>
          <ThemeToggle variant="onNavy" />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-5 pt-5 pb-[70px]">
        {children}
      </main>
    </div>
  );
}
