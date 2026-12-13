import type { Metadata } from 'next';
import { AuthSplit } from '@/components/layout/AuthSplit';
import { ForgotPasswordScreen } from '@/features/auth/ForgotPasswordScreen';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <AuthSplit tagline="Locked out? It happens.">
      <ForgotPasswordScreen />
    </AuthSplit>
  );
}
