import type { Metadata } from 'next';
import { Stage } from '@/components/layout/Stage';
import { JoinFlow } from '@/features/join/JoinFlow';

export const metadata: Metadata = { title: 'Join an exam' };

export default function JoinPage() {
  return (
    <Stage homeLink>
      <JoinFlow />
    </Stage>
  );
}
