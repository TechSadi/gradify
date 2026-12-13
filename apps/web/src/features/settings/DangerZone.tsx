'use client';

import type { UserDTO } from '@gradify/shared';
import { LoaderCircle } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { FormAlert } from '@/features/auth/FormAlert';
import { messageOf } from '@/features/auth/formErrors';
import { TextField } from '@/features/auth/TextField';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/useAuth';
import { SETTINGS } from './messages';

type FieldErrors = Partial<Record<'confirmEmail' | 'password', string>>;

/** Field errors from a VALIDATION_ERROR, or null when it names no field of this form. */
function fieldErrorsOf(error: unknown): FieldErrors | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'INVALID_CREDENTIALS') return { password: SETTINGS.password.wrong };
  if (error.code !== 'VALIDATION_ERROR' || !Array.isArray(error.details)) return null;
  const found: FieldErrors = {};
  for (const detail of error.details as { path?: unknown; message?: unknown }[]) {
    if (
      (detail.path === 'confirmEmail' || detail.path === 'password') &&
      typeof detail.message === 'string'
    ) {
      found[detail.path] = detail.message;
    }
  }
  return Object.keys(found).length > 0 ? found : null;
}

/** Danger zone: Delete account, confirmed with the email (and the password, if there is one). */
export function DangerZone({ user }: { user: UserDTO }) {
  return (
    <section
      aria-labelledby="delete-account-title"
      className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-danger-text bg-card px-5 py-[18px] md:px-6"
    >
      <div className="min-w-0">
        <h2 id="delete-account-title" className="text-body font-bold text-danger-text">
          {SETTINGS.deleteAccount.title}
        </h2>
        <p className="text-[13px] text-muted-foreground">{SETTINGS.deleteAccount.description}</p>
      </div>
      <DeleteAccountDialog user={user} />
    </section>
  );
}

function DeleteAccountDialog({ user }: { user: UserDTO }) {
  const { endSession } = useAuth();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const emailMatches = email.trim().toLowerCase() === user.email.toLowerCase();
  const ready = emailMatches && (!user.hasPassword || password.length > 0);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setEmail('');
      setPassword('');
      setErrors({});
      setFailure(null);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setErrors({});
    setFailure(null);
    try {
      await api('/api/users/me', {
        method: 'DELETE',
        body: { confirmEmail: email.trim(), ...(user.hasPassword ? { password } : {}) },
      });
      // Longer than usual: the homepage loads behind it.
      toast.success(SETTINGS.deleteAccount.done, { duration: 10_000 });
      endSession('/');
    } catch (error) {
      const fields = fieldErrorsOf(error);
      if (fields) setErrors(fields);
      else setFailure(error);
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="danger-outline" size="sm">
          {SETTINGS.deleteAccount.action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{SETTINGS.deleteAccount.confirmTitle}</DialogTitle>
          <DialogDescription>{SETTINGS.deleteAccount.confirmDescription}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-3.5">
          {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
          <TextField
            id="delete-email"
            label={SETTINGS.deleteAccount.email}
            type="email"
            autoComplete="off"
            placeholder={user.email}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={errors.confirmEmail}
          />
          {user.hasPassword && (
            <TextField
              id="delete-password"
              label={SETTINGS.deleteAccount.password}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={errors.password}
            />
          )}
          <DialogFooter className="mt-1">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                {SETTINGS.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" variant="danger" disabled={!ready || busy} aria-busy={busy}>
              {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {SETTINGS.deleteAccount.action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
