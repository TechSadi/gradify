import type { Metadata } from 'next';
import { NewExamScreen } from '@/features/exams/NewExamScreen';

export const metadata: Metadata = { title: 'New exam' };

export default function NewExamPage() {
  return <NewExamScreen />;
}
