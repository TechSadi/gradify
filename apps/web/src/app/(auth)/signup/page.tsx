import type { Metadata } from 'next';
import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { AuthSplit } from '@/components/layout/AuthSplit';

export const metadata: Metadata = { title: 'Teacher sign up' };

export default function SignUpPage() {
  return (
    <AuthSplit
      tagline="Assessments made simple for teachers."
      title="Create your teacher account"
      description="Free for teachers. Set up your first exam in a few minutes."
    >
      <NotBuiltYet />
    </AuthSplit>
  );
}
