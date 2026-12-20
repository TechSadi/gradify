import type { RosterRow } from '@gradify/shared';
import { WifiOff } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Badge } from '@/components/ui/badge';
import { LIVE } from './messages';

type Variant = NonNullable<ComponentProps<typeof Badge>['variant']>;

// Mockup: Waiting on the track colour, Answering sky, Submitted green. Disconnected is not drawn:
// the warning pill with an icon, so it doesn't rely on colour alone.
const VARIANT: Record<RosterRow['status'], Variant> = {
  waiting: 'neutral',
  answering: 'sky',
  submitted: 'success',
  disconnected: 'warning',
};

export function RosterStatusPill({ status }: { status: RosterRow['status'] }) {
  return (
    <Badge variant={VARIANT[status]}>
      {status === 'disconnected' && <WifiOff aria-hidden="true" />}
      {LIVE.status[status]}
    </Badge>
  );
}
