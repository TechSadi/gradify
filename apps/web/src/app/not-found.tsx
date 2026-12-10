import { CircleQuestionMark } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MessageCard } from '@/components/common/MessageCard';
import { Stage } from '@/components/layout/Stage';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <Stage>
      <MessageCard
        icon={CircleQuestionMark}
        code="404"
        title="Page not found"
        description="The page you’re looking for doesn’t exist or has moved."
      >
        <Button asChild size="lg">
          <Link href="/">Go to homepage</Link>
        </Button>
      </MessageCard>
    </Stage>
  );
}
