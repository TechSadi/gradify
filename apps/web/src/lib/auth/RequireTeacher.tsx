'use client';

import { LoaderCircle, WifiOff } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';
import { useAuth } from './useAuth';

/**
 * Shows teacher pages to signed-in teachers only. middleware.ts already redirects most
 * signed-out visitors using the gr_si hint; this is the check that relies on a real token.
 */
export function RequireTeacher({ children }: { children: ReactNode }) {
  const { status, signedOutByUser, retry } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status !== 'signedOut') return;
    router.replace(signedOutByUser ? '/signin' : `/signin?next=${encodeURIComponent(pathname)}`);
  }, [status, signedOutByUser, pathname, router]);

  if (status === 'signedIn') return children;

  if (status === 'error') {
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

  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LoaderCircle aria-hidden="true" className="size-8 animate-spin text-muted-foreground" />
      <p role="status" className="sr-only">
        Loading…
      </p>
    </div>
  );
}
