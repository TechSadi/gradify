import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { AuthSplit } from '@/components/layout/AuthSplit';

export const metadata: Metadata = { title: 'Verify email' };

export default function VerifyEmailPage() {
  return (
    <AuthSplit tagline="One last step." title="Verify your email">
      <NotBuiltYet />
    </AuthSplit>
  );
}
