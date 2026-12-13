import type { Metadata } from 'next';
import { AuthSplit } from '@/components/layout/AuthSplit';
import { ResetPasswordScreen } from '@/features/auth/ResetPasswordScreen';

export const metadata: Metadata = { title: 'Reset password' };

export default function ResetPasswordPage() {
  return (
    <AuthSplit tagline="Locked out? It happens.">
      <ResetPasswordScreen />
    </AuthSplit>
  );
}
