import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';

export const metadata: Metadata = { title: 'Privacy' };

export default function PrivacyPage() {
  return (
    <>
      <h1 className="text-center text-page-title-sm md:text-page-title">Privacy</h1>
      <NotBuiltYet />
    </>
  );
}
