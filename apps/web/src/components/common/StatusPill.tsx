import type { ExamDisplayStatus } from '@gradify/shared';
import type { ComponentProps } from 'react';
import { Badge } from '@/components/ui/badge';

const STATUS: Record<
  ExamDisplayStatus,
  { label: string; variant: NonNullable<ComponentProps<typeof Badge>['variant']> }
> = {
  draft: { label: 'Draft', variant: 'neutral' },
  scheduled: { label: 'Scheduled', variant: 'info' },
  live: { label: 'Live', variant: 'success' },
  closed: { label: 'Closed', variant: 'amber' },
};

export function StatusPill({ status }: { status: ExamDisplayStatus }) {
  const { label, variant } = STATUS[status];
  return (
    <Badge variant={variant} dot>
      {label}
    </Badge>
  );
}
