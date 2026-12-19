import type { Metadata } from 'next';
import { DoneScreen } from '@/features/done/DoneScreen';

export const metadata: Metadata = { title: 'Exam submitted' };
// Per student, never cached (the no-store header is set for every student page).
export const dynamic = 'force-dynamic';

export default async function DonePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <DoneScreen code={code} />;
}
