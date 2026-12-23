import type { Metadata } from 'next';
import { ResultsView } from '@/features/results/ResultsView';

export const metadata: Metadata = { title: 'Results and analytics' };

export default async function ResultsAndAnalyticsPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return <ResultsView sessionId={sessionId} />;
}
