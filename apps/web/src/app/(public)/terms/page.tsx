import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';

export const metadata: Metadata = { title: 'Terms' };

export default function TermsPage() {
  return (
    <>
      <h1 className="text-center text-page-title-sm md:text-page-title">Terms</h1>
      <NotBuiltYet />
    </>
  );
}
