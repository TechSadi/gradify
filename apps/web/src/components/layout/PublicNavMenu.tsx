'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { SECTION_LINKS, SIGN_IN, SIGN_UP } from './publicNav';

const ITEM =
  'flex min-h-11 items-center rounded-segment px-2 text-[15px] font-semibold text-navbar-sub hover:text-primary-foreground focus-visible:-outline-offset-2';

/**
 * What doesn't fit in the public navbar, below 1181 px (DESIGN-NOTES.md 4.4).
 * The panel hangs under the bar, so the header must be `relative`.
 */
export function PublicNavMenu() {
  const id = useId();
  const pathname = usePathname();
  // Remembers the page it was opened on, so going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const isOpen = openOn === pathname;
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpenOn(null);
      button.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpenOn(null);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen]);

  const close = () => setOpenOn(null);

  return (
    <div ref={root} className="min-[1181px]:hidden">
      <button
        ref={button}
        type="button"
        aria-label={isOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        onClick={() => setOpenOn(isOpen ? null : pathname)}
        className="flex size-11 shrink-0 items-center justify-center rounded-full border border-navbar-border text-navbar-sub hover:bg-navbar-border/40"
      >
        {isOpen ? (
          <X aria-hidden="true" className="size-5" strokeWidth={2} />
        ) : (
          <Menu aria-hidden="true" className="size-5" strokeWidth={2} />
        )}
      </button>

      {isOpen && (
        <nav
          id={id}
          aria-label="Menu"
          className="absolute inset-x-0 top-full border-t border-navbar-border bg-navbar shadow-popover duration-150 animate-in fade-in slide-in-from-top-1"
        >
          <div className="mx-auto flex max-w-public flex-col gap-1 px-4 pt-2 pb-4 whitespace-normal md:px-8">
            <ul className="flex flex-col">
              {SECTION_LINKS.map(({ label, href }) => (
                <li key={href}>
                  <Link href={href} onClick={close} className={ITEM}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
            {/* From 1024 px both teacher links are in the bar. */}
            <div className="mt-2 flex flex-col gap-2 border-t border-navbar-border pt-4 lg:hidden">
              <Link
                href={SIGN_UP.href}
                onClick={close}
                className="flex h-11 items-center justify-center rounded-full border-[1.5px] border-navbar-outline px-5 text-body font-semibold text-primary-foreground hover:bg-navbar-border/40"
              >
                {SIGN_UP.label}
              </Link>
              <Link
                href={SIGN_IN.href}
                onClick={close}
                className={`${ITEM} justify-center text-navbar-foreground md:hidden`}
              >
                {SIGN_IN.label}
              </Link>
            </div>
          </div>
        </nav>
      )}
    </div>
  );
}
