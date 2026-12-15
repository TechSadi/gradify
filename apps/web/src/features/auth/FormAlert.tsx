'use client';

import { CircleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';

/**
 * A form-wide error, such as wrong credentials. Takes focus when it appears or its text changes,
 * so screen readers announce it, but not when the form merely renders again.
 */
export function FormAlert({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const announced = useRef<string | null>(null);
  // After every render: `children` can be a new object with the same text.
  useEffect(() => {
    const text = ref.current?.textContent ?? '';
    if (text === announced.current) return;
    announced.current = text;
    ref.current?.focus();
  });

  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="flex gap-2.5 rounded-input bg-danger-soft px-3.5 py-3 text-[13px] leading-normal text-danger-text"
    >
      <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
