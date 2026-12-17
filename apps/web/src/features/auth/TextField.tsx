import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';

interface FieldProps {
  /** The control's id. */
  id: string;
  label: string;
  /** After the label, such as "(optional)". */
  labelHint?: string | undefined;
  /** On the right of the label row, such as "Forgot password?". */
  labelAside?: ReactNode;
  error?: ReactNode;
  /** Under the input and above the error, such as the password strength hint. */
  below?: ReactNode;
}

interface TextFieldProps extends FieldProps, Omit<ComponentProps<'input'>, 'id'> {}

/** The aria attributes that tie a control to its Field. */
export function fieldAria(id: string, error: ReactNode, describedBy?: string) {
  const descriptions = [describedBy, error ? `${id}-error` : null].filter(Boolean).join(' ');
  return {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': descriptions || undefined,
  };
}

/** The label above and the error under any control. Spread fieldAria() on the control. */
export function Field({
  id,
  label,
  labelHint,
  labelAside,
  error,
  below,
  children,
}: FieldProps & { children: ReactNode }) {
  return (
    <div>
      <div className="mb-[7px] flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-semibold">
          {label}
          {labelHint && <span className="font-medium text-muted-foreground"> {labelHint}</span>}
        </label>
        {labelAside}
      </div>
      {children}
      {below}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-[13px] text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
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
  return (
    <Field {...{ id, label, labelHint, labelAside, error, below }}>
      <Input {...input} id={id} {...fieldAria(id, error, describedBy)} />
    </Field>
  );
}
