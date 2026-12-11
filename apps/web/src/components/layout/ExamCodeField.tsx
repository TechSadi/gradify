'use client';

import { JOIN_CODE_LENGTH } from '@gradify/shared';
import { ArrowRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';

/** Takes a student to the exam. The join page explains a code that is wrong or incomplete. */
export function ExamCodeField() {
  const id = useId();
  const router = useRouter();
  const [value, setValue] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const code = value.replace(/\D/g, '');
    router.push(code.length === JOIN_CODE_LENGTH ? `/j/${code}` : '/join');
  }

  return (
    // White in both themes, as in the mockups.
    <form
      action="/join"
      onSubmit={submit}
      aria-label="Join an exam"
      className="light flex items-center gap-2 rounded-full bg-card py-1 pr-1 pl-[18px] text-foreground has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring"
    >
      <label htmlFor={id} className="sr-only">
        Student exam code
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Student exam code"
        value={value}
        onChange={(event) => setValue(event.target.value)}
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
