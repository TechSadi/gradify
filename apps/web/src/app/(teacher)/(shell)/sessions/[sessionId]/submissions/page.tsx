import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SubmissionsScreen } from '@/features/submissions/SubmissionsScreen';

export const metadata: Metadata = { title: 'Student submissions' };

export default async function SubmissionsPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  // useSearchParams (the ?student= pop-up) needs a Suspense boundary.
  return (
    <Suspense>
      <SubmissionsScreen sessionId={sessionId} />
    </Suspense>
  );
}
