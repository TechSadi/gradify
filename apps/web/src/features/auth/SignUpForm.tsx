'use client';

import {
  type AuthResponse,
  authResponseSchema,
  ERROR_MESSAGES,
  type SignUpInput,
  signUpSchema,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { setSession } from '@/lib/auth/session';
import { FormFooter, OrDivider, SubmitButton, TEXT_LINK } from './AuthFormParts';
import { FormAlert } from './FormAlert';
import { messageOf, setFieldErrors } from './formErrors';
import { GoogleButton } from './GoogleButton';
import { PasswordStrength } from './PasswordStrength';
import { TextField } from './TextField';

type FormValues = z.input<typeof signUpSchema>;

const FIELDS = ['name', 'email', 'password', 'school', 'acceptTerms'] as const;
/** The API's message ends with "Sign in instead.", which becomes the link here. */
const EMAIL_TAKEN = ERROR_MESSAGES.EMAIL_TAKEN.replace(' Sign in instead.', '');

export function SignUpForm() {
  const router = useRouter();
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, SignUpInput>({
    resolver: zodResolver(signUpSchema),
    // The terms box starts unticked: consent has to be given (DESIGN-NOTES 4.5).
    defaultValues: { name: '', email: '', password: '', school: '', acceptTerms: false as true },
  });
  const [name, email, password] = useWatch({ control, name: ['name', 'email', 'password'] });

  const onSubmit = async (values: SignUpInput) => {
    setFailure(null);
    try {
      const auth = await api<AuthResponse>('/api/auth/signup', {
        method: 'POST',
        body: values,
        auth: false,
        schema: authResponseSchema,
      });
      setSession(auth);
      router.push('/verify-email');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_TAKEN') {
        setError('email', { type: 'taken', message: EMAIL_TAKEN }, { shouldFocus: true });
        return;
      }
      if (setFieldErrors(error, FIELDS, setError)) return;
      setFailure(error);
    }
  };

  const emailError =
    errors.email?.type === 'taken' ? (
      <>
        {errors.email.message}{' '}
        <Link href="/signin" className="font-bold underline">
          Sign in instead
        </Link>
      </>
    ) : (
      errors.email?.message
    );

  return (
    <div className="flex flex-col gap-3.5">
      <GoogleButton label="Sign up with Google" />
      <OrDivider />
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3.5">
        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <TextField
          id="su-name"
          label="Full name"
          autoComplete="name"
          placeholder="e.g. Aminata Ndiaye"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          id="su-email"
          label="Work or school email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          error={emailError}
          {...register('email')}
        />
        <TextField
          id="su-pass"
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 10 characters"
          aria-describedby="su-pass-strength"
          below={
            <PasswordStrength
              id="su-pass-strength"
              password={password}
              userInputs={[name, email].filter(Boolean)}
            />
          }
          error={errors.password?.message}
          {...register('password')}
        />
        <TextField
          id="su-org"
          label="School or university"
          labelHint="(optional)"
          autoComplete="organization"
          placeholder="e.g. Université Cheikh Anta Diop"
          error={errors.school?.message}
          {...register('school')}
        />
        <div>
          <label className="flex min-h-11 items-start gap-2.5 py-2.5 text-[13px] leading-normal text-foreground-sub">
            <input
              type="checkbox"
              className="mt-[3px] size-4 shrink-0 accent-sky"
              aria-invalid={errors.acceptTerms ? true : undefined}
              aria-describedby={errors.acceptTerms ? 'su-terms-error' : undefined}
              {...register('acceptTerms')}
            />
            <span>
              I agree to the{' '}
              <Link href="/terms" className={TEXT_LINK}>
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link href="/privacy" className={TEXT_LINK}>
                Privacy Policy
              </Link>
              .
            </span>
          </label>
          {errors.acceptTerms && (
            <p id="su-terms-error" className="text-[13px] text-danger-text">
              {errors.acceptTerms.message}
            </p>
          )}
        </div>
        <SubmitButton busy={isSubmitting}>Create account</SubmitButton>
      </form>
      <FormFooter>
        Already have an account?{' '}
        <Link href="/signin" className={TEXT_LINK}>
          Sign in
        </Link>
      </FormFooter>
    </div>
  );
}
