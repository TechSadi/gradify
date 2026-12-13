import { Check } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';

const BENEFITS = [
  'Create exams in minutes, or import your existing PDF and Word papers',
  'Run them live in class or schedule them, with automatic marking',
  'Students join with a code. They never need an account',
];

/** The heading and sub-copy styles, for children that draw their own heading. */
export const AUTH_TITLE = 'text-page-title-sm font-extrabold md:text-[28px]';
export const AUTH_DESCRIPTION = 'text-[15px] leading-[1.55] text-foreground-sub';

interface AuthSplitProps {
  /** On the navy panel, such as "Good to see you again." */
  tagline: string;
  /** The page heading. Leave it out when the children draw their own (verify email). */
  title?: string;
  description?: string;
  children: ReactNode;
}

/** Navy panel on the left, form on the right. Below 1024 px only the form is left. */
export function AuthSplit({ tagline, title, description, children }: AuthSplitProps) {
  return (
    <div className="flex min-h-dvh">
      <aside className="relative hidden w-[42%] shrink-0 flex-col overflow-hidden bg-navbar px-14 py-9 text-navbar-sub lg:flex">
        <Curve />
        <Link href="/" className="relative w-fit">
          <Logo variant="onDark" />
        </Link>
        <div className="relative my-auto max-w-[440px] py-8">
          <p className="text-[34px] leading-[1.15] font-extrabold tracking-[-0.03em] text-primary-foreground">
            {tagline}
          </p>
          <ul className="mt-7 flex flex-col gap-4 text-[15px]">
            {BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-start gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-sky/[.18] text-accent-on-navy">
                  <Check aria-hidden="true" className="size-[13px]" strokeWidth={2.6} />
                </span>
                {benefit}
              </li>
            ))}
          </ul>
        </div>
        <Link
          href="/join"
          className="relative w-fit text-body font-semibold hover:text-primary-foreground"
        >
          Are you a student? Join an exam with your code →
        </Link>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col px-5 py-4 lg:px-10 lg:py-7">
        <Link href="/" className="mb-2 flex min-h-11 w-fit items-center lg:hidden">
          <Logo />
        </Link>
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="flex min-h-11 items-center text-body font-semibold text-foreground-sub hover:text-foreground"
          >
            ← Back to home
          </Link>
          <ThemeToggle className="bg-card" />
        </div>
        <div className="flex flex-1 items-center justify-center py-6">
          <div className="w-full max-w-[420px]">
            {title ? (
              <>
                <h1 className={AUTH_TITLE}>{title}</h1>
                {description && <p className={`mt-2 ${AUTH_DESCRIPTION}`}>{description}</p>}
                <div className="mt-[26px]">{children}</div>
              </>
            ) : (
              children
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

/** The amber band across the bottom of the panel. */
function Curve() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 300"
      preserveAspectRatio="none"
      className="absolute bottom-0 left-0 h-[260px] w-full"
    >
      <path d="M0 300V190C160 120 380 90 600 30V300Z" className="fill-amber" opacity=".9" />
      <path d="M0 300V225C170 160 390 135 600 80V300Z" className="fill-navbar" />
    </svg>
  );
}
