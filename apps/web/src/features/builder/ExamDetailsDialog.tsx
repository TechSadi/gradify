'use client';

import type { ExamDetailDTO, UpdateExamInput } from '@gradify/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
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
import { ExamDetailsFields } from '@/features/exams/ExamDetailsFields';
import {
  changesOf,
  FIELDS,
  formOf,
  type NewExamInput,
  newExamFormSchema,
  type NewExamValues,
} from '@/features/exams/newExamForm';
import { DETAILS } from './messages';

interface DetailsFormProps {
  exam: ExamDetailDTO;
  onSave: (changes: UpdateExamInput) => Promise<void>;
  onDone: () => void;
}

interface ExamDetailsDialogProps extends Omit<DetailsFormProps, 'onDone'> {
  trigger: ReactNode;
}

/** The builder's Settings: what Create exam asked for. */
export function ExamDetailsDialog({ trigger, exam, onSave }: ExamDetailsDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{DETAILS.title}</DialogTitle>
          <DialogDescription>{DETAILS.description}</DialogDescription>
        </DialogHeader>
        {/* Mounted with the dialog, so it always opens with the current details. */}
        <DetailsForm exam={exam} onSave={onSave} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function DetailsForm({ exam, onSave, onDone }: DetailsFormProps) {
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<NewExamInput, unknown, NewExamValues>({
    resolver: zodResolver(newExamFormSchema),
    defaultValues: formOf(exam),
  });

  const onSubmit = async (values: NewExamValues) => {
    setFailure(null);
    const changes = changesOf(values, dirtyFields);
    try {
      if (Object.keys(changes).length > 0) await onSave(changes);
      onDone();
    } catch (error) {
      if (!setFieldErrors(error, FIELDS, setError)) setFailure(error);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-5"
    >
      <ExamDetailsFields idPrefix="details" register={register} errors={errors} />
      {failure !== null && <FormAlert>{messageOf(failure)}</FormAlert>}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            {DETAILS.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
          {DETAILS.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
