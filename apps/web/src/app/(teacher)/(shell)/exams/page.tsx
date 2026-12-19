import type { Metadata } from 'next';
import { ExamsScreen } from '@/features/exams/ExamsScreen';

export const metadata: Metadata = { title: 'My exams' };

export default function ExamsPage() {
  return <ExamsScreen />;
}
