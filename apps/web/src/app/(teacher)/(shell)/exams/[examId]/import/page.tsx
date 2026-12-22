import type { Metadata } from 'next';
import { ImportScreen } from '@/features/import/ImportScreen';

export const metadata: Metadata = { title: 'Import questions' };

export default async function ImportPage({ params }: { params: Promise<{ examId: string }> }) {
  const { examId } = await params;
  return <ImportScreen examId={examId} />;
}
