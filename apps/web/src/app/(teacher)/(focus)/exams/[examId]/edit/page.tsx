import type { Metadata } from 'next';
import { BuilderScreen } from '@/features/builder/BuilderScreen';

export const metadata: Metadata = { title: 'Exam builder' };

export default async function ExamBuilderPage({ params }: { params: Promise<{ examId: string }> }) {
  const { examId } = await params;
  return <BuilderScreen examId={examId} />;
}
