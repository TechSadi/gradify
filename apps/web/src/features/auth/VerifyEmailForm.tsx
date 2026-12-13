'use client';

import {
  EMAIL_CODE_RESEND_COOLDOWN_SEC,
  type UserDTO,
  type VerifyEmailResponse,
  verifyEmailResponseSchema,
  verifyEmailSchema,
} from '@gradify/shared';
import { Mail } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AUTH_DESCRIPTION, AUTH_TITLE } from '@/components/layout/AuthSplit';
import { api, ApiError } from '@/lib/api';
import { FormFooter, SubmitButton, TEXT_LINK } from './AuthFormParts';
import { CodeInput, type CodeInputHandle, emptyCode } from './CodeInput';
import { FormAlert } from './FormAlert';
import { messageOf } from './formErrors';

const ERROR_ID = 'verify-code-error';
const COOLDOWN_MS = EMAIL_CODE_RESEND_COOLDOWN_SEC * 1000;

interface VerifyEmailFormProps {
  email: string;
  onVerified: (user: UserDTO) => void;
  /** "Wrong email? Change it". */
  onChangeEmail: () => void;
}

/** Step 1 of the verify screen: enter the 6-digit code, or ask for a new one. */
export function VerifyEmailForm({ email, onVerified, onChangeEmail }: VerifyEmailFormProps) {
  const [digits, setDigits] = useState(emptyCode);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const codeInput = useRef<CodeInputHandle>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = verifyEmailSchema.safeParse({ code: digits.join('') });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? null);
      codeInput.current?.focus();
      return;
    }
    setFieldError(null);
    setFailure(null);
    setBusy(true);
    try {
      const { user } = await api<VerifyEmailResponse>('/api/auth/verify-email', {
        method: 'POST',
        body: parsed.data,
        schema: verifyEmailResponseSchema,
      });
      onVerified(user);
    } catch (error) {
      setFailure(error);
      setDigits(emptyCode());
      setBusy(false);
    }
  };

  return (
    <div>
      <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-sky-soft text-sky-text">
        <Mail aria-hidden="true" className="size-[26px]" strokeWidth={1.8} />
      </span>
      <h1 className={AUTH_TITLE}>Verify your email</h1>
      <p className={`mt-2 mb-[26px] break-words ${AUTH_DESCRIPTION}`}>
        We sent a 6-digit code to <strong>{email}</strong>. Enter it below to activate your account.
      </p>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3.5">
        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <div>
          <CodeInput
            ref={codeInput}
            digits={digits}
            onChange={(next) => {
              setDigits(next);
              setFieldError(null);
            }}
            invalid={fieldError !== null}
            describedBy={fieldError ? ERROR_ID : undefined}
            disabled={busy}
          />
          {fieldError && (
            <p id={ERROR_ID} className="mt-1.5 text-[13px] text-danger-text">
              {fieldError}
            </p>
          )}
        </div>
        <SubmitButton busy={busy}>Verify email</SubmitButton>
      </form>
      <FormFooter>
        Wrong email?{' '}
        <button type="button" onClick={onChangeEmail} className={`${TEXT_LINK} min-h-11`}>
          Change it
        </button>{' '}
        · <ResendCode />
      </FormFooter>
    </div>
  );
}

/**
 * "Resend code", or "Resend code in 0:42" while the 60 s cooldown runs. The API owns the
 * cooldown: a refusal restarts the countdown from its Retry-After.
 */
function ResendCode() {
  // A code was just sent: on sign-up, or by the resend that brought the teacher back here.
  const [availableAt, setAvailableAt] = useState(() => Date.now() + COOLDOWN_MS);
  const [now, setNow] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const left = Math.max(0, Math.ceil((availableAt - now) / 1000));

  useEffect(() => {
    if (left === 0) return;
    // Ticks only while counting down; nothing runs once resend is available.
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [left]);

  const resend = async () => {
    setSending(true);
    setNotice('');
    try {
      await api('/api/auth/verify-email/resend', { method: 'POST' });
      setNotice('We sent a new code.');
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

  const restart = (ms: number) => {
    const at = Date.now();
    setNow(at);
    setAvailableAt(at + ms);
  };

  return (
    <>
      {left > 0 ? (
        <span className="font-bold text-muted-foreground">
          Resend code in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </span>
      ) : (
        <button
          type="button"
          onClick={resend}
          disabled={sending}
          className={`${TEXT_LINK} min-h-11 disabled:opacity-50`}
        >
          Resend code
        </button>
      )}
      <span role="status" className="mt-2 block text-[13px] empty:hidden">
        {notice}
      </span>
    </>
  );
}
