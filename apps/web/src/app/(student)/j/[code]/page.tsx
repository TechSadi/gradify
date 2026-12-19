import type { Metadata } from 'next';
import { Stage } from '@/components/layout/Stage';
import { JoinFlow } from '@/features/join/JoinFlow';

export const metadata: Metadata = { title: 'Join an exam' };

/** /j/482913, the link a teacher shares: pre-fills the code and jumps to the name step. */
export default async function JoinWithCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <Stage homeLink>
      <JoinFlow initialCode={code.replace(/\D/g, '')} />
    </Stage>
  );
}
