import type { Metadata } from 'next';
import { PublishScreen } from '@/features/publish/PublishScreen';

export const metadata: Metadata = { title: 'Settings and publish' };

export default async function PublishPage({ params }: { params: Promise<{ examId: string }> }) {
  const { examId } = await params;
  return <PublishScreen examId={examId} />;
}
