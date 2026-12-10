import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { FocusHeader } from '@/components/layout/FocusHeader';

export const metadata: Metadata = { title: 'Preview as student' };

export default function PreviewAsStudentPage() {
  return (
    <>
      <FocusHeader title="Preview as student" />
      <main>
        <NotBuiltYet />
      </main>
    </>
  );
}
