'use client';

import {
  MAX_DISPLAY_TITLE_LENGTH,
  MAX_SCHOOL_LENGTH,
  teacherNameSchema,
  type UpdateUserInput,
  type UserDTO,
  userSchema,
} from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Avatar } from '@/components/common/Avatar';
import { Button } from '@/components/ui/button';
import { FormAlert } from '@/features/auth/FormAlert';
import { messageOf, setFieldErrors } from '@/features/auth/formErrors';
import { TextField } from '@/features/auth/TextField';
import { api } from '@/lib/api';
import { updateUser } from '@/lib/auth/session';
import { initialsOf } from '@/lib/auth/teacherDisplay';
import { SETTINGS } from './messages';

const optionalText = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`);

const formSchema = z.object({
  name: teacherNameSchema,
  displayTitle: optionalText(MAX_DISPLAY_TITLE_LENGTH),
  school: optionalText(MAX_SCHOOL_LENGTH),
});
type FormInput = z.input<typeof formSchema>;
type FormValues = z.output<typeof formSchema>;

const FIELDS = ['name', 'displayTitle', 'school'] as const;

const valuesOf = (user: UserDTO): FormInput => ({
  name: user.name,
  displayTitle: user.displayTitle ?? '',
  school: user.school ?? '',
});

/** Name, title, school and the (read-only) email. Sends only what changed. */
export function ProfileCard({ user }: { user: UserDTO }) {
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: valuesOf(user),
  });

  const onSubmit = async (values: FormValues) => {
    setFailure(null);
    const saved = valuesOf(user);
    const changes: UpdateUserInput = {};
    if (values.name !== saved.name) changes.name = values.name;
    // The API turns an emptied field into null.
    if (values.displayTitle !== saved.displayTitle) changes.displayTitle = values.displayTitle;
    if (values.school !== saved.school) changes.school = values.school;
    if (Object.keys(changes).length === 0) return reset(valuesOf(user));

    try {
      const updated = await api('/api/users/me', {
        method: 'PATCH',
        body: changes,
        schema: userSchema,
      });
      updateUser(updated);
      reset(valuesOf(updated));
      toast.success(SETTINGS.profile.saved);
    } catch (error) {
      if (!setFieldErrors(error, FIELDS, setError)) setFailure(error);
    }
  };

  return (
    <section aria-label={SETTINGS.tabs[0].label} className="rounded-card border bg-card p-5 md:p-6">
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-[18px]">
        <Avatar
          name={user.name}
          initials={initialsOf(user.name)}
          className="size-16 bg-sky-soft text-[20px] font-extrabold text-sky-text"
        />
        {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            id="profile-name"
            label={SETTINGS.profile.name}
            autoComplete="name"
            error={errors.name?.message}
            {...register('name')}
          />
          <TextField
            id="profile-title"
            label={SETTINGS.profile.title}
            autoComplete="organization-title"
            error={errors.displayTitle?.message}
            {...register('displayTitle')}
          />
          <TextField
            id="profile-email"
            label={SETTINGS.profile.email}
            type="email"
            value={user.email}
            readOnly
            className="bg-surface text-foreground-sub"
          />
          <TextField
            id="profile-school"
            label={SETTINGS.profile.school}
            autoComplete="organization"
            error={errors.school?.message}
            {...register('school')}
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={!isDirty || isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {SETTINGS.profile.save}
          </Button>
        </div>
      </form>
    </section>
  );
}
