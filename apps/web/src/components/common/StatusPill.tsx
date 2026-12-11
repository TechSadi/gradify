import type { ComponentProps } from 'react';
import { Badge } from '@/components/ui/badge';

/** What a teacher sees, worked out from the exam and its latest session. */
export type DisplayStatus = 'draft' | 'scheduled' | 'live' | 'closed';

const STATUS: Record<
  DisplayStatus,
  { label: string; variant: NonNullable<ComponentProps<typeof Badge>['variant']> }
> = {
  draft: { label: 'Draft', variant: 'neutral' },
  scheduled: { label: 'Scheduled', variant: 'info' },
  live: { label: 'Live', variant: 'success' },
  closed: { label: 'Closed', variant: 'amber' },
};

export function StatusPill({ status }: { status: DisplayStatus }) {
  const { label, variant } = STATUS[status];
  return (
    <Badge variant={variant} dot>
      {label}
    </Badge>
  );
}
