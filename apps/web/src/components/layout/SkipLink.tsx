/** The first stop for the keyboard. The page's <main> needs id="main". */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="fixed top-2 left-2 z-50 flex min-h-11 -translate-y-20 items-center rounded-full bg-card px-4 text-body font-semibold text-foreground shadow-popover focus:translate-y-0"
    >
      Skip to content
    </a>
  );
}
