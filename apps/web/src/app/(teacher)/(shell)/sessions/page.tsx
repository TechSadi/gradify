import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SessionsScreen } from '@/features/sessions/SessionsScreen';

export const metadata: Metadata = { title: 'Sessions' };

export default function SessionsPage() {
  // useSearchParams needs a Suspense boundary.
  return (
    <Suspense>
      <SessionsScreen />
    </Suspense>
  );
}
