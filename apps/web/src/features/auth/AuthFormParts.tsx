import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useMounted } from '@/hooks/useMounted';

/** The "or" line between the Google button and the email form. */
export function OrDivider() {
  return (
    <div className="my-1 flex items-center gap-3 text-[13px] text-muted-foreground">
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      or
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * Full-width navy pill; keeps its label while busy so it doesn't jump. Disabled until React
 * has hydrated: before that a click (or Enter) would submit the form natively as a GET and
 * put the password in the address bar.
 */
export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  const mounted = useMounted();
  return (
    <Button
      type="submit"
      size="lg"
      disabled={busy || !mounted}
      aria-busy={busy}
      className="mt-1 w-full"
    >
      {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
      {children}
    </Button>
  );
}

/** The sentence under the form, such as "Already have an account? Sign in". */
export function FormFooter({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-center text-body text-foreground-sub">{children}</p>;
}

export const TEXT_LINK = 'font-bold text-sky-text hover:underline';
