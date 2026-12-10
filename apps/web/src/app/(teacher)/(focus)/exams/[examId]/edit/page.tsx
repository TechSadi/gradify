import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { FocusHeader } from '@/components/layout/FocusHeader';

export const metadata: Metadata = { title: 'Exam builder' };

export default function ExamBuilderPage() {
  return (
    <>
      <FocusHeader title="Exam builder" />
      <main>
        <NotBuiltYet />
      </main>
    </>
  );
}
