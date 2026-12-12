import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { ExamCodeField } from './ExamCodeField';
import { PublicNavMenu } from './PublicNavMenu';
import { SECTION_LINKS, SIGN_IN, SIGN_UP } from './publicNav';

/**
 * What doesn't fit moves into the menu (DESIGN-NOTES.md 4.4): the section links below
 * 1181 px, sign up below 1024 px, sign in below 768 px. Phones get the code field in the hero.
 */
export function PublicNavbar() {
  return (
    <header className="relative z-30 bg-navbar text-navbar-foreground">
      <div className="mx-auto flex max-w-public items-center justify-between gap-3 px-4 py-3.5 whitespace-nowrap md:px-8 md:py-4 lg:gap-6">
        <div className="flex min-w-0 items-center gap-8">
          <Link href="/" className="flex min-h-11 items-center">
            <Logo variant="onDark" />
          </Link>
          <nav
            aria-label="Main"
            className="hidden items-center gap-6 text-[15px] font-semibold text-navbar-sub min-[1181px]:flex"
          >
            {SECTION_LINKS.map(({ label, href }) => (
              <Link key={href} href={href} className="py-2 hover:text-primary-foreground">
                {label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2 md:gap-3">
          <div className="max-md:hidden">
            <ExamCodeField />
          </div>
          <Link
            href={SIGN_UP.href}
            className="hidden h-11 items-center rounded-full border-[1.5px] border-navbar-outline px-5 text-body font-semibold text-primary-foreground hover:bg-navbar-border/40 lg:flex"
          >
            {SIGN_UP.label}
          </Link>
          <Link
            href={SIGN_IN.href}
            className="hidden min-h-11 items-center px-1.5 text-body font-semibold hover:text-primary-foreground md:flex"
          >
            {SIGN_IN.label}
          </Link>
          <ThemeToggle variant="onNavy" />
          <PublicNavMenu />
        </div>
      </div>
    </header>
  );
}
