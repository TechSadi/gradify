import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { FocusHeader } from '@/components/layout/FocusHeader';

export const metadata: Metadata = { title: 'Live classroom' };

export default function LiveClassroomPage() {
  return (
    <>
      <FocusHeader title="Live classroom" />
      <main>
        <NotBuiltYet />
      </main>
    </>
  );
}
