import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { FocusHeader } from '@/components/layout/FocusHeader';

export const metadata: Metadata = { title: 'Results and analytics' };

export default function ResultsAndAnalyticsPage() {
  return (
    <>
      <FocusHeader title="Results and analytics" />
      <main>
        <NotBuiltYet />
      </main>
    </>
  );
}
