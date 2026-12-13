import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Settings } from '@/features/settings/SettingsScreen';

export const metadata: Metadata = { title: 'Account settings' };

export default function SettingsPage() {
  // useSearchParams needs a Suspense boundary.
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}
