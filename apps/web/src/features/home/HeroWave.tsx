/** Navy and amber curves from the top of the page, behind the navbar and the hero. */
export function HeroWave() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 720"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[560px] w-full md:h-[720px]"
    >
      <path
        d="M0 0H1440V350C1150 190 560 110 0 128Z"
        className="fill-amber opacity-100 dark:opacity-90"
      />
      <path d="M0 0H1440V300C1150 160 560 92 0 108Z" className="fill-navbar" />
    </svg>
  );
}
