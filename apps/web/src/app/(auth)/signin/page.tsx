import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { AuthSplit } from '@/components/layout/AuthSplit';

export const metadata: Metadata = { title: 'Teacher sign in' };

export default function SignInPage() {
  return (
    <AuthSplit
      tagline="Good to see you again."
      title="Welcome back"
      description="Sign in to your teacher account."
    >
      <NotBuiltYet />
    </AuthSplit>
  );
}
