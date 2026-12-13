'use client';

import { ERROR_MESSAGES, newPasswordSchema, resetPasswordSchema } from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Lock } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { clearSession } from '@/lib/auth/session';
import { SubmitButton } from './AuthFormParts';
import { FormAlert } from './FormAlert';
import { messageOf, setFieldErrors } from './formErrors';
import { StepIntro } from './StepIntro';
import { TextField } from './TextField';

const formSchema = z
  .object({ password: newPasswordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, {
    path: ['confirm'],
    message: "The passwords don't match.",
  });
type FormValues = z.infer<typeof formSchema>;

const FIELDS = ['password'] as const;

/** The token from `#token=…`, or null when it is missing or malformed. */
function tokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return resetPasswordSchema.shape.token.safeParse(token).success ? token : null;
}

/**
 * The token, read once from the fragment and kept until the screen unmounts: the fragment is
 * taken out of the address bar right after. A module value, so React can read it as an
 * external store (undefined on the server, which never sees the fragment).
 */
let captured: string | null | undefined;
const subscribe = () => () => {};
function readToken(): string | null {
  if (captured === undefined || window.location.hash) {
    captured = tokenFromHash(window.location.hash);
  }
  return captured;
}

type Step = 'set' | 'invalid' | 'done';

/**
 * /reset-password#token=…: Set a new password → Password updated. The token travels in the
 * URL fragment, which browsers never send to a server; it is read once and taken out of the
 * address bar so it doesn't stay in the history.
 */
export function ResetPasswordScreen() {
  const token = useSyncExternalStore(subscribe, readToken, () => undefined);
  const [step, setStep] = useState<Step>('set');

  useEffect(() => {
    readToken();
    if (window.location.hash) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, '', pathname + search);
    }
    return () => {
      captured = undefined;
    };
  }, []);

  if (step === 'done') return <Done />;
  if (step === 'invalid' || token === null) return <InvalidLink />;
  return (
    <SetPassword
      token={token}
      onDone={() => setStep('done')}
      onInvalid={() => setStep('invalid')}
    />
  );
}

interface SetPasswordProps {
  token: string | null | undefined;
  onDone: () => void;
  onInvalid: () => void;
}

function SetPassword({ token, onDone, onInvalid }: SetPasswordProps) {
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { password: '', confirm: '' },
  });

  const onSubmit = async ({ password }: FormValues) => {
    if (!token) return;
    setFailure(null);
    try {
      await api('/api/auth/password/reset', {
        method: 'POST',
        body: { token, password },
        auth: false,
      });
      // The API ended every session, this browser's too.
      clearSession();
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RESET_TOKEN_INVALID') return onInvalid();
      if (setFieldErrors(error, FIELDS, setError)) return;
      setFailure(error);
    }
  };

  return (
    <div>
      <Intro />
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3.5">
        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <TextField
          id="np1"
          label="New password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 10 characters"
          error={errors.password?.message}
          {...register('password')}
        />
        <TextField
          id="np2"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          placeholder="Type it again"
          error={errors.confirm?.message}
          {...register('confirm')}
        />
        <SubmitButton busy={isSubmitting}>Update password</SubmitButton>
      </form>
    </div>
  );
}

function Intro() {
  return (
    <StepIntro icon={Lock} title="Set a new password">
      Choose a password you haven&apos;t used here before.
    </StepIntro>
  );
}

/** Missing, malformed, expired or used: the only way on is a new link. */
function InvalidLink() {
  return (
    <div>
      <Intro />
      <FormAlert>
        {ERROR_MESSAGES.RESET_TOKEN_INVALID}{' '}
        <Link href="/forgot-password" className="font-bold underline">
          Request a new link
        </Link>
      </FormAlert>
    </div>
  );
}

function Done() {
  return (
    <div>
      <StepIntro icon={Check} tone="success" title="Password updated" focusOnMount>
        You&apos;re all set. Use your new password next time you sign in.
      </StepIntro>
      <Button asChild size="lg" className="w-full">
        <Link href="/signin">Back to sign in</Link>
      </Button>
    </div>
  );
}
