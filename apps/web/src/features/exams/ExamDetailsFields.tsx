import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, fieldAria, TextField } from '@/features/auth/TextField';
import { NEW_EXAM } from './messages';
import type { NewExamInput } from './newExamForm';

interface ExamDetailsFieldsProps {
  idPrefix: string;
  register: UseFormRegister<NewExamInput>;
  errors: FieldErrors<NewExamInput>;
}

/** Title, course, time limit and instructions: on Create exam and in the builder's Settings. */
export function ExamDetailsFields({ idPrefix, register, errors }: ExamDetailsFieldsProps) {
  const { details } = NEW_EXAM;
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="md:col-span-2">
        <TextField
          id={id('title')}
          label={details.examTitle}
          autoComplete="off"
          error={errors.title?.message}
          {...register('title')}
        />
      </div>
      <TextField
        id={id('course')}
        label={details.course}
        autoComplete="off"
        error={errors.course?.message}
        {...register('course')}
      />
      <Field id={id('time')} label={details.timeLimit} error={errors.timeLimitSec?.message}>
        <div className="relative">
          <Input
            id={id('time')}
            inputMode="numeric"
            autoComplete="off"
            className="pr-20"
            {...fieldAria(id('time'), errors.timeLimitSec?.message, id('time-unit'))}
            {...register('timeLimitSec')}
          />
          <span
            id={id('time-unit')}
            className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-body text-muted-foreground"
          >
            {details.minutes}
          </span>
        </div>
      </Field>
      <div className="md:col-span-2">
        <Field
          id={id('instructions')}
          label={details.instructions}
          labelHint={details.optional}
          error={errors.instructions?.message}
        >
          <Textarea
            id={id('instructions')}
            rows={3}
            {...fieldAria(id('instructions'), errors.instructions?.message)}
            {...register('instructions')}
          />
        </Field>
      </div>
    </div>
  );
}
