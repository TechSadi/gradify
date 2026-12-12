import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';

interface TextFieldProps extends Omit<ComponentProps<'input'>, 'id'> {
  id: string;
  label: string;
  /** After the label, such as "(optional)". */
  labelHint?: string;
  /** On the right of the label row, such as "Forgot password?". */
  labelAside?: ReactNode;
  error?: ReactNode;
  /** Under the input and above the error, such as the password strength hint. */
  below?: ReactNode;
}

/** Label 13/600 above a 46 px input, error 13 px below (DESIGN-NOTES 4.5). */
export function TextField({
  id,
  label,
  labelHint,
  labelAside,
  error,
  below,
  'aria-describedby': describedBy,
  ...input
}: TextFieldProps) {
  const errorId = `${id}-error`;
  const descriptions = [describedBy, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div>
      <div className="mb-[7px] flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-semibold">
          {label}
          {labelHint && <span className="font-medium text-muted-foreground"> {labelHint}</span>}
        </label>
        {labelAside}
      </div>
      <Input
        {...input}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={descriptions || undefined}
      />
      {below}
      {error && (
        <p id={errorId} className="mt-1.5 text-[13px] text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
