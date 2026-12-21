import { MonitorSmartphone } from 'lucide-react';
import Link from 'next/link';
import { MessageCard } from '@/components/common/MessageCard';
import { Button } from '@/components/ui/button';
import { JOIN_ERRORS } from '@/features/join/messages';
import { STUDENT_EXAM } from './messages';

/**
 * PARTICIPANT_REPLACED (docs/SOCKET-EVENTS.md): the student continued on another device, so
 * this tab is closed. Shown by the exam and the waiting room. Goes inside a Stage.
 */
export function ReplacedCard() {
  return (
    <MessageCard
      icon={MonitorSmartphone}
      tone="amber"
      title={STUDENT_EXAM.replaced.title}
      description={STUDENT_EXAM.replaced.body}
    >
      <Button asChild variant="secondary" size="lg" className="w-full sm:w-auto">
        <Link href="/">{JOIN_ERRORS.home}</Link>
      </Button>
    </MessageCard>
  );
}
