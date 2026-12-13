'use client';

import {
  type ForgotPasswordInput,
  forgotPasswordSchema,
  PASSWORD_RESET_RESEND_COOLDOWN_SEC,
  PASSWORD_RESET_TTL_MIN,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { useCountdown } from '@/hooks/useCountdown';
import { api, ApiError } from '@/lib/api';
import { SubmitButton, TEXT_LINK } from './AuthFormParts';
import { FormAlert } from './FormAlert';
import { messageOf, setFieldErrors } from './formErrors';
import { StepIntro } from './StepIntro';
import { TextField } from './TextField';

type FormValues = z.input<typeof forgotPasswordSchema>;

const COOLDOWN_MS = PASSWORD_RESET_RESEND_COOLDOWN_SEC * 1000;
const FIELDS = ['email'] as const;

/** Always 204, whether or not the email has an account. */
const requestLink = (body: ForgotPasswordInput) =>
  api('/api/auth/password/forgot', { method: 'POST', body, auth: false });

/** /forgot-password: Forgot → Check your inbox (DESIGN-NOTES 2.1 row 5). */
export function ForgotPasswordScreen() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  return sentTo === null ? <Forgot onSent={setSentTo} /> : <CheckInbox email={sentTo} />;
}

function Forgot({ onSent }: { onSent: (email: string) => void }) {
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotPasswordInput) => {
    setFailure(null);
    try {
      await requestLink(values);
      onSent(values.email);
    } catch (error) {
      if (setFieldErrors(error, FIELDS, setError)) return;
      setFailure(error);
    }
  };

  return (
    <div>
      <StepIntro icon={Lock} title="Forgot your password?">
        Enter the email you signed up with and we&apos;ll send you a link to reset it.
      </StepIntro>
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3.5">
        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <TextField
          id="fp-email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          error={errors.email?.message}
          {...register('email')}
        />
        <SubmitButton busy={isSubmitting}>Send reset link</SubmitButton>
        <Link
          href="/signin"
          className="mx-auto flex min-h-11 items-center text-sm font-semibold text-sky-text hover:underline"
        >
          ← Back to sign in
        </Link>
      </form>
    </div>
  );
}

/**
 * "Check your inbox", with "resend in 0:42" while the countdown runs. The API's per-email
 * limit is what enforces: a refusal restarts the countdown from its Retry-After.
 */
function CheckInbox({ email }: { email: string }) {
  const { left, label, restart } = useCountdown(COOLDOWN_MS);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');

  const resend = async () => {
    setSending(true);
    setNotice('');
    try {
      await requestLink({ email });
      setNotice('We sent a new link.');
      restart(COOLDOWN_MS);
    } catch (error) {
      if (error instanceof ApiError && error.retryAfterSec !== undefined) {
        restart(error.retryAfterSec * 1000);
      } else {
        setNotice(messageOf(error));
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <StepIntro icon={Mail} title="Check your inbox" focusOnMount>
        We sent a reset link to <strong>{email}</strong>. The link works for{' '}
        {PASSWORD_RESET_TTL_MIN} minutes.
      </StepIntro>
      <p className="mt-1 text-center text-sm text-foreground-sub">
        Didn&apos;t get it? Check spam, or{' '}
        {left > 0 ? (
          <span className="font-bold text-sky-text">resend in {label}</span>
        ) : (
          <button
            type="button"
            onClick={resend}
            disabled={sending}
            className={`${TEXT_LINK} min-h-11 disabled:opacity-50`}
          >
            resend
          </button>
        )}
      </p>
      <p role="status" className="mt-2 text-center text-[13px] empty:hidden">
        {notice}
      </p>
    </div>
  );
}
