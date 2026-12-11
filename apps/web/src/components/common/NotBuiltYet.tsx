import { Construction } from 'lucide-react';
import { EmptyState } from './EmptyState';

/** Fills a route until its real screen replaces it. Delete it with the last placeholder. */
export function NotBuiltYet() {
  return (
    <EmptyState
      icon={Construction}
      title="This screen isn't built yet"
      description="It will be added in a later step."
    />
  );
}
