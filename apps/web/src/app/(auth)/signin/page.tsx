import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthSplit } from '@/components/layout/AuthSplit';
import { SignInForm } from '@/features/auth/SignInForm';

export const metadata: Metadata = { title: 'Teacher sign in' };

export default function SignInPage() {
  return (
    <AuthSplit
      tagline="Good to see you again."
      title="Welcome back"
      description="Sign in to your teacher account."
    >
      {/* SignInForm reads ?next=, which needs a Suspense boundary on a static page. */}
      <Suspense>
        <SignInForm />
      </Suspense>
    </AuthSplit>
  );
}
