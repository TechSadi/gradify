'use client';

import {
  type AuthResponse,
  authResponseSchema,
  safeNextPath,
  type SignInInput,
  signInSchema,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { APP_NAME } from '@/config';
import { api, ApiError } from '@/lib/api';
import { setSession } from '@/lib/auth/session';
import { FormFooter, OrDivider, SubmitButton, TEXT_LINK } from './AuthFormParts';
import { FormAlert } from './FormAlert';
import { messageOf, setFieldErrors } from './formErrors';
import { GoogleButton } from './GoogleButton';
import { TextField } from './TextField';

type FormValues = z.input<typeof signInSchema>;

const FIELDS = ['email', 'password'] as const;

export function SignInForm() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, SignInInput>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '', keepSignedIn: false },
  });

  const onSubmit = async (values: SignInInput) => {
    setFailure(null);
    try {
      const auth = await api<AuthResponse>('/api/auth/signin', {
        method: 'POST',
        body: values,
        auth: false,
        schema: authResponseSchema,
      });
      setSession(auth);
      // Unverified teachers can't open teacher pages yet: skip the detour through RequireTeacher.
      router.replace(auth.user.emailVerified ? safeNextPath(next) : '/verify-email');
    } catch (error) {
      if (setFieldErrors(error, FIELDS, setError)) return;
      resetField('password');
      setFailure(error);
    }
  };

  const locked = failure instanceof ApiError && failure.code === 'ACCOUNT_LOCKED';

  return (
    <div className="flex flex-col gap-3.5">
      <GoogleButton label="Continue with Google" />
      <OrDivider />
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3.5">
        {failure !== null && (
          <FormAlert>
            {messageOf(failure)}
            {locked && (
              <>
                {' '}
                <Link href="/forgot-password" className="font-bold underline">
                  Reset your password
                </Link>
              </>
            )}
          </FormAlert>
        )}
        <TextField
          id="si-email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          id="si-pass"
          label="Password"
          type="password"
          autoComplete="current-password"
          placeholder="Your password"
          labelAside={
            <Link
              href="/forgot-password"
              className="-my-3 py-3 text-[13px] font-semibold text-sky-text hover:underline"
            >
              Forgot password?
            </Link>
          }
          error={errors.password?.message}
          {...register('password')}
        />
        <label className="flex min-h-11 items-center gap-2.5 text-[13px] text-foreground-sub">
          <input type="checkbox" className="size-4 accent-sky" {...register('keepSignedIn')} />
          Keep me signed in on this device
        </label>
        <SubmitButton busy={isSubmitting}>Sign in</SubmitButton>
      </form>
      <FormFooter>
        New to {APP_NAME}?{' '}
        <Link href="/signup" className={TEXT_LINK}>
          Create a teacher account
        </Link>
      </FormFooter>
    </div>
  );
}
