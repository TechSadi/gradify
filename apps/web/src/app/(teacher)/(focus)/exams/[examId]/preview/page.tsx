import type { Metadata } from 'next';
import { PreviewScreen } from '@/features/preview/PreviewScreen';

export const metadata: Metadata = { title: 'Preview as student' };

export default async function PreviewAsStudentPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const { examId } = await params;
  return <PreviewScreen examId={examId} />;
}
