import type { Metadata } from 'next';
import { Stage } from '@/components/layout/Stage';
import { Lobby } from '@/features/join/Lobby';

export const metadata: Metadata = { title: 'Waiting room' };

export default async function LobbyPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <Stage homeLink>
      <Lobby code={code} />
    </Stage>
  );
}
