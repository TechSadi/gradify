'use client';

import type { UserDTO } from '@gradify/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AUTH_DESCRIPTION, AUTH_TITLE } from '@/components/layout/AuthSplit';
import { Button } from '@/components/ui/button';
import { SIGN_OUT_FAILED } from '@/lib/auth/AuthProvider';
import { AuthLoading } from '@/lib/auth/RequireTeacher';
import { updateUser } from '@/lib/auth/session';
import { useAuth } from '@/lib/auth/useAuth';
import { FormAlert } from './FormAlert';
import { VerifyEmailForm } from './VerifyEmailForm';

/**
 * /verify-email: for a signed-in teacher who hasn't verified yet. Signed-out visitors go to
 * sign in and come back; verified teachers arriving here go to the dashboard. After a correct
 * code the page stays here and shows the verified state.
 */
export function VerifyEmailScreen() {
  const { status, user, signOut, retry } = useAuth();
  const router = useRouter();
  const [justVerified, setJustVerified] = useState(false);
  // Set while "Change it" signs out, so the signed-out redirect doesn't race it.
  const leaving = useRef(false);

  useEffect(() => {
    if (leaving.current) return;
    if (status === 'signedOut') router.replace('/signin?next=%2Fverify-email');
    else if (status === 'signedIn' && user?.emailVerified && !justVerified) {
      router.replace('/dashboard');
    }
  }, [status, user, justVerified, router]);

  if (justVerified) return <Verified />;
  if (status === 'error') return <Unreachable retry={retry} />;
  if (status !== 'signedIn' || !user || user.emailVerified) return <AuthLoading inline />;

  const onVerified = (verified: UserDTO) => {
    setJustVerified(true);
    updateUser(verified);
  };

  const onChangeEmail = async () => {
    leaving.current = true;
    try {
      await signOut();
    } catch {
      leaving.current = false;
      toast.error(SIGN_OUT_FAILED);
      return;
    }
    router.replace('/signup');
  };

  return (
    <VerifyEmailForm email={user.email} onVerified={onVerified} onChangeEmail={onChangeEmail} />
  );
}

/** The page-load refresh couldn't reach the API (same copy as RequireTeacher). */
function Unreachable({ retry }: { retry: () => void }) {
  return (
    <div className="flex flex-col gap-3.5">
      <h1 className={AUTH_TITLE}>Verify your email</h1>
      <FormAlert>We can’t reach the server. Check your connection and try again.</FormAlert>
      <Button size="lg" className="w-full" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

/** Step 2: "You're verified" with the two ways forward. */
function Verified() {
  return (
    <div>
      <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-success-soft text-success-text">
        <Check aria-hidden="true" className="size-[26px]" strokeWidth={1.8} />
      </span>
      <h1 className={AUTH_TITLE}>You&apos;re verified</h1>
      <p className={`mt-2 mb-[26px] ${AUTH_DESCRIPTION}`}>
        Your teacher account is ready. Let&apos;s create your first exam.
      </p>
      <div className="flex flex-col gap-3">
        <Button asChild size="lg" className="w-full">
          <Link href="/exams/new">Create my first exam</Link>
        </Button>
        <Button asChild variant="secondary" size="lg" className="w-full font-semibold">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
