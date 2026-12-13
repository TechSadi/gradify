import type { Metadata } from 'next';
import { AuthSplit } from '@/components/layout/AuthSplit';
import { VerifyEmailScreen } from '@/features/auth/VerifyEmailScreen';

export const metadata: Metadata = { title: 'Verify email' };

export default function VerifyEmailPage() {
  return (
    <AuthSplit tagline="One last step.">
      <VerifyEmailScreen />
    </AuthSplit>
  );
}
