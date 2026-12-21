'use client';

import { formatJoinCode, type SessionListItem } from '@gradify/shared';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { useRunAgain } from './api';
import { SESSIONS } from './messages';

const ACTION_CLASS = 'md:h-[34px]';

/**
 * Run again on a Past row. A live session gets a new lobby straight away, then its live view
 * opens. A scheduled session needs a new window, so it goes to the publish page.
 */
export function RunAgainButton({ session }: { session: SessionListItem }) {
  if (session.mode === 'scheduled') {
    return (
      <Button asChild variant="secondary" size="sm" className={ACTION_CLASS}>
        <Link href={`/exams/${session.examId}/publish`}>
          <RotateCcw aria-hidden="true" />
          {SESSIONS.action.runAgain}
        </Link>
      </Button>
    );
  }
  return <RunLiveAgain sessionId={session.id} />;
}

function RunLiveAgain({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const runAgain = useRunAgain();

  const onClick = () =>
    runAgain.mutate(sessionId, {
      onSuccess: ({ session }) => {
        toast.success(SESSIONS.action.ranAgain(formatJoinCode(session.joinCode)));
        router.push(`/sessions/${session.id}/live`);
      },
      onError: (error) => toast.error(messageOf(error)),
    });

  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={onClick}
      disabled={runAgain.isPending}
      className={ACTION_CLASS}
    >
      {runAgain.isPending ? (
        <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      ) : (
        <RotateCcw aria-hidden="true" />
      )}
      {SESSIONS.action.runAgain}
    </Button>
  );
}
