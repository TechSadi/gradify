'use client';

import {
  type AuthResponse,
  authResponseSchema,
  existingPasswordSchema,
  newPasswordSchema,
  type UserDTO,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { messageOf, setFieldErrors } from '@/features/auth/formErrors';
import { PasswordStrength } from '@/features/auth/PasswordStrength';
import { TextField } from '@/features/auth/TextField';
import { api, ApiError } from '@/lib/api';
import { setSession } from '@/lib/auth/session';
import { SETTINGS } from './messages';

const formSchema = z.object({
  currentPassword: existingPasswordSchema,
  newPassword: newPasswordSchema,
});
type FormValues = z.infer<typeof formSchema>;

const FIELDS = ['currentPassword', 'newPassword'] as const;

/** Change password: this browser gets a new session, every other device is signed out. */
export function ChangePasswordDialog({ user }: { user: UserDTO }) {
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const newPassword = useWatch({ control, name: 'newPassword' });

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      reset();
      setFailure(null);
    }
  };

  const onSubmit = async (body: FormValues) => {
    setFailure(null);
    try {
      const session: AuthResponse = await api('/api/auth/password/change', {
        method: 'POST',
        body,
        schema: authResponseSchema,
      });
      setSession(session);
      onOpenChange(false);
      toast.success(SETTINGS.password.changed);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
        return setError(
          'currentPassword',
          { type: 'server', message: SETTINGS.password.wrong },
          { shouldFocus: true },
        );
      }
      if (!setFieldErrors(error, FIELDS, setError)) setFailure(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm">
          {SETTINGS.password.change}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{SETTINGS.password.change}</DialogTitle>
          <DialogDescription>{SETTINGS.password.dialogDescription}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3.5">
          {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
          <TextField
            id="current-password"
            label={SETTINGS.password.current}
            type="password"
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            {...register('currentPassword')}
          />
          <TextField
            id="new-password"
            label={SETTINGS.password.next}
            type="password"
            autoComplete="new-password"
            placeholder="At least 10 characters"
            aria-describedby="new-password-strength"
            error={errors.newPassword?.message}
            below={
              <PasswordStrength
                id="new-password-strength"
                password={newPassword}
                userInputs={[user.name, user.email]}
              />
            }
            {...register('newPassword')}
          />
          <DialogFooter className="mt-1">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                {SETTINGS.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
              {isSubmitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {SETTINGS.password.change}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
