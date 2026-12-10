import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { AuthSplit } from '@/components/layout/AuthSplit';

export const metadata: Metadata = { title: 'Reset password' };

export default function ResetPasswordPage() {
  return (
    <AuthSplit
      tagline="Locked out? It happens."
      title="Set a new password"
      description="Choose a password you haven't used here before."
    >
      <NotBuiltYet />
    </AuthSplit>
  );
}
