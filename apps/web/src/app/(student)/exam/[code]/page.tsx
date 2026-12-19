import type { Metadata } from 'next';
import { ExamScreen } from '@/features/exam/ExamScreen';

export const metadata: Metadata = { title: 'Exam' };
// Per student, never cached (the no-store header is set for every student page).
export const dynamic = 'force-dynamic';

export default async function ExamPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <ExamScreen code={code} />;
}
