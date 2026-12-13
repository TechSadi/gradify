'use client';

import { LoaderCircle, WifiOff } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';
import { useAuth } from './useAuth';

/**
 * Shows teacher pages to signed-in, verified teachers only. middleware.ts already redirects
 * most signed-out visitors using the gr_si hint; this is the check that relies on a real
 * token. Unverified teachers go to /verify-email (the API refuses them anyway).
 */
export function RequireTeacher({ children }: { children: ReactNode }) {
  const { status, user, signedOutByUser, retry } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const unverified = status === 'signedIn' && !user?.emailVerified;

  useEffect(() => {
    if (unverified) router.replace('/verify-email');
    if (status !== 'signedOut') return;
    router.replace(signedOutByUser ? '/signin' : `/signin?next=${encodeURIComponent(pathname)}`);
  }, [status, unverified, signedOutByUser, pathname, router]);

  if (status === 'signedIn' && !unverified) return children;
  if (status === 'error') return <AuthUnreachable retry={retry} />;
  return <AuthLoading />;
}

/** While the session is checked, or while redirecting. `inline` fits inside a page's layout. */
export function AuthLoading({ inline = false }: { inline?: boolean }) {
  return (
    <div
      className={
        inline ? 'flex justify-center py-10' : 'flex min-h-dvh items-center justify-center'
      }
    >
      <LoaderCircle aria-hidden="true" className="size-8 animate-spin text-muted-foreground" />
      <p role="status" className="sr-only">
        Loading…
      </p>
    </div>
  );
}

/** The page-load refresh could not reach the API. */
export function AuthUnreachable({ retry }: { retry: () => void }) {
  return (
    <Stage>
      <MessageCard
        icon={WifiOff}
        tone="amber"
        title="We can’t reach the server"
        description="Check your connection and try again."
      >
        <Button size="lg" onClick={retry}>
          Try again
        </Button>
      </MessageCard>
    </Stage>
  );
}
