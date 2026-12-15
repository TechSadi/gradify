'use client';

import { TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';
import { reportError } from '@/lib/sentry';

/** Never shows the error itself: its message may hold internal details. */
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  // The boundary catches the error, so the global handlers never see it.
  useEffect(() => reportError(error), [error]);

  return (
    <Stage>
      <MessageCard
        icon={TriangleAlert}
        tone="danger"
        title="Something went wrong"
        description="Sorry, this page couldn’t be shown. Reload it to try again."
      >
        {/* A full reload also fixes a tab left open across a new release. */}
        <Button size="lg" onClick={() => location.reload()}>
          Reload
        </Button>
      </MessageCard>
    </Stage>
  );
}
