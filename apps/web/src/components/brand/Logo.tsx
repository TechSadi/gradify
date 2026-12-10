import { APP_NAME } from '@/config';
import { cn } from '@/lib/utils';

interface LogoProps {
  /** Width of the tile in px. Everything else scales with it. */
  size?: number;
  /** `onDark` for navy grounds, `onLight` for the page and cards. */
  variant?: 'onDark' | 'onLight';
  className?: string;
}

/** The working logo (docs/design/DESIGN-NOTES.md section 10). */
export function Logo({ size = 32, variant = 'onLight', className }: LogoProps) {
  // The mockups draw it at 32 px.
  const scaled = (px: number) => (px * size) / 32;
  return (
    <span className={cn('inline-flex items-center', className)} style={{ gap: scaled(10) }}>
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center bg-sky text-primary-foreground"
        style={{ width: size, height: size, borderRadius: scaled(10) }}
      >
        <svg
          width={scaled(17)}
          height={scaled(17)}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
      <span
        className={cn(
          'leading-none font-extrabold tracking-[-0.02em]',
          variant === 'onDark' ? 'text-primary-foreground' : 'text-foreground',
        )}
        style={{ fontSize: scaled(21) }}
      >
        {APP_NAME}
      </span>
    </span>
  );
}
