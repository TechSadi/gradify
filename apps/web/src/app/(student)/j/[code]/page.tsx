import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { Stage } from '@/components/layout/Stage';

export const metadata: Metadata = { title: 'Join an exam' };

export default function JoinWithCodePage() {
  return (
    <Stage homeLink>
      <div className="w-full max-w-[640px] rounded-[24px] bg-card px-5 py-7 text-center shadow-popover md:px-12 md:py-11">
        <h1 className="text-page-title-sm">Join an exam</h1>
        <NotBuiltYet />
      </div>
    </Stage>
  );
}
