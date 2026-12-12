'use client';

import { JOIN_CODE_LENGTH } from '@gradify/shared';
import { ArrowRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

const CODE_FIELD = 'code';

/** Takes a student to the exam. The join page explains a code that is wrong or incomplete. */
function useExamCode() {
  const id = useId();
  const router = useRouter();
  const [value, setValue] = useState('');

  return {
    form: {
      action: '/join',
      'aria-label': 'Join an exam',
      onSubmit: (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        // Read the field, not the state: a code typed before the page finished loading
        // is in the field but never reached the state.
        const typed = new FormData(event.currentTarget).get(CODE_FIELD);
        const code = (typeof typed === 'string' ? typed : value).replace(/\D/g, '');
        router.push(code.length === JOIN_CODE_LENGTH ? `/j/${code}` : '/join');
      },
    },
    input: {
      id,
      name: CODE_FIELD,
      type: 'text',
      inputMode: 'numeric',
      autoComplete: 'off',
      value,
      // Extra digits stay: cutting a code short could open someone else's exam.
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setValue(event.target.value.replace(/[^\d ]/g, '')),
    },
  } as const;
}

/** In the navbar. */
export function ExamCodeField() {
  const { form, input } = useExamCode();

  return (
    // White in both themes, as in the mockups.
    <form
      {...form}
      className="light flex items-center gap-2 rounded-full bg-card py-1 pr-1 pl-[18px] text-foreground has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring"
    >
      <label htmlFor={input.id} className="sr-only">
        Student exam code
      </label>
      <input
        {...input}
        placeholder="Student exam code"
        className="w-[150px] bg-transparent text-body outline-none placeholder:text-muted-foreground"
      />
      <button
        type="submit"
        aria-label="Join exam"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
      >
        <ArrowRight aria-hidden="true" className="size-4" strokeWidth={2.4} />
      </button>
    </form>
  );
}

/** In the homepage hero on phones, where the navbar has no room for it. */
export function HeroExamCodeField() {
  const { form, input } = useExamCode();

  return (
    <form {...form} className="rounded-card border bg-card p-4">
      <label htmlFor={input.id} className="text-[13px] font-bold">
        Student? Enter your exam code
      </label>
      <div className="mt-2.5 flex gap-2">
        <input
          {...input}
          placeholder="e.g. 482 913"
          className="h-12 min-w-0 flex-1 rounded-full border-[1.5px] border-input-border bg-background px-4 text-[16px] font-semibold placeholder:text-muted-foreground"
        />
        <Button type="submit" size="lg" className="h-12 px-[18px]">
          Join
        </Button>
      </div>
    </form>
  );
}
