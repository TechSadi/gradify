import { DEFAULT_NEXT_PATH } from '@gradify/shared';

const START_PATH = '/api/auth/google/start';

/**
 * Where the Google button goes: the API's start route, which redirects to Google.
 * `next` is checked again by the API (safeNextPath); `keep` is "Keep me signed in".
 */
export function googleStartHref({
  next,
  keep,
}: { next?: string | undefined; keep?: boolean | undefined } = {}): string {
  const params = new URLSearchParams();
  if (next && next !== DEFAULT_NEXT_PATH) params.set('next', next);
  if (keep) params.set('keep', '1');
  const query = params.toString();
  return query ? `${START_PATH}?${query}` : START_PATH;
}

/**
 * A link styled as the mockup's button: it leaves the app for the API and Google, so it is a
 * whole-page navigation, not a next/link.
 */
export function GoogleButton({
  label,
  next,
  keepSignedIn,
}: {
  label: 'Sign up with Google' | 'Continue with Google';
  next?: string;
  keepSignedIn?: boolean;
}) {
  return (
    <a
      href={googleStartHref({ next, keep: keepSignedIn })}
      className="inline-flex h-[46px] w-full items-center justify-center gap-[9px] rounded-full border-[1.5px] border-input-border bg-card px-5 text-[15px] font-semibold text-foreground transition-colors duration-150 hover:bg-surface"
    >
      <GoogleMark />
      {label}
    </a>
  );
}

/** Google's own colours: a brand mark, not part of the palette. */
export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.8l7.8-6.1z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}
