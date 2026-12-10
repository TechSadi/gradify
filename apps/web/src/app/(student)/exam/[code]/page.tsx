import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { Logo } from '@/components/brand/Logo';
import { ThemeToggle } from '@/components/common/ThemeToggle';

export const metadata: Metadata = { title: 'Exam' };

export default function ExamPage() {
  return (
    <>
      <header className="flex items-center justify-between border-b bg-card px-4 py-3 md:px-8">
        <Logo size={26} />
        <ThemeToggle variant="square" />
      </header>
      <main className="mx-auto max-w-[820px] px-4 py-8">
        <h1 className="text-center text-page-title-sm">Exam</h1>
        <NotBuiltYet />
      </main>
    </>
  );
}
