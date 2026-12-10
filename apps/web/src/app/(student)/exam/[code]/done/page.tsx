import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { Stage } from '@/components/layout/Stage';

export const metadata: Metadata = { title: 'Exam submitted' };

export default function DonePage() {
  return (
    <Stage>
      <div className="w-full max-w-[640px] rounded-[24px] bg-card px-5 py-7 text-center shadow-popover md:px-12 md:py-11">
        <h1 className="text-page-title-sm">Exam submitted</h1>
        <NotBuiltYet />
      </div>
    </Stage>
  );
}
