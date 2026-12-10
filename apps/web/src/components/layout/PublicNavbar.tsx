import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { ExamCodeField } from './ExamCodeField';

const SECTIONS = [
  { label: 'How it works', href: '/#how' },
  { label: 'Features', href: '/#features' },
  { label: 'FAQ', href: '/#faq' },
];

/** On phones only the logo, sign in and theme button are left; the code field is in the hero. */
export function PublicNavbar() {
  return (
    <header className="bg-navbar text-navbar-foreground">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-4 py-3.5 whitespace-nowrap md:px-8 md:py-4 lg:gap-6">
        <div className="flex items-center gap-8">
          <Link href="/" className="flex min-h-11 items-center">
            <Logo variant="onDark" />
          </Link>
          <nav
            aria-label="Main"
            className="hidden items-center gap-6 text-[15px] font-semibold text-navbar-sub min-[1181px]:flex"
          >
            {SECTIONS.map(({ label, href }) => (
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
            href="/signup"
            className="hidden h-11 items-center rounded-full border-[1.5px] border-navbar-outline px-5 text-body font-semibold text-primary-foreground hover:bg-navbar-border/40 md:flex"
          >
            Teacher sign up
          </Link>
          <Link
            href="/signin"
            className="flex min-h-11 items-center px-1.5 text-body font-semibold hover:text-primary-foreground"
          >
            Teacher sign in
          </Link>
          <ThemeToggle variant="onNavy" />
        </div>
      </div>
    </header>
  );
}
