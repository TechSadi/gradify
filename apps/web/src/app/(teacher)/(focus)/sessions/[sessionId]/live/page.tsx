import type { Metadata } from 'next';
import { LiveView } from '@/features/live/LiveView';

export const metadata: Metadata = { title: 'Live classroom' };

export default async function LiveClassroomPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return <LiveView sessionId={sessionId} />;
}
