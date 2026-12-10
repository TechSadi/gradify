import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { AuthSplit } from '@/components/layout/AuthSplit';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <AuthSplit
      tagline="Locked out? It happens."
      title="Forgot your password?"
      description="Enter the email you signed up with and we'll send you a link to reset it."
    >
      <NotBuiltYet />
    </AuthSplit>
  );
}
