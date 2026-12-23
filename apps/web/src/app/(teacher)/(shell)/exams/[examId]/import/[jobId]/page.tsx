import type { Metadata } from 'next';
import { ImportJobScreen } from '@/features/import/ImportJobScreen';

export const metadata: Metadata = { title: 'Import questions' };

export default async function ImportJobPage({
  params,
}: {
  params: Promise<{ examId: string; jobId: string }>;
}) {
  const { examId, jobId } = await params;
  return <ImportJobScreen examId={examId} jobId={jobId} />;
}
