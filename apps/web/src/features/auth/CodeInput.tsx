'use client';

import { EMAIL_CODE_LENGTH } from '@gradify/shared';
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
  useImperativeHandle,
  useRef,
} from 'react';
export interface CodeInputHandle {
  focus: () => void;
}

interface CodeInputProps {
  /** One entry per box: a digit or ''. */
  digits: string[];
  onChange: (digits: string[]) => void;
  invalid?: boolean;
  /** Id of the error text. */
  describedBy?: string | undefined;
  disabled?: boolean;
  ref?: Ref<CodeInputHandle>;
}

export const emptyCode = (): string[] => Array.from({ length: EMAIL_CODE_LENGTH }, () => '');

const onlyDigits = (value: string) => value.replace(/\D/g, '');

/**
 * Six one-digit boxes (DESIGN-NOTES 2.1 row 6). Typing moves on, Backspace moves back, and a
 * pasted or autofilled code fills every box from the one it lands in.
 */
export function CodeInput({
  digits,
  onChange,
  invalid,
  describedBy,
  disabled,
  ref,
}: CodeInputProps) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const focusBox = (index: number) =>
    boxes.current[Math.max(0, Math.min(EMAIL_CODE_LENGTH - 1, index))]?.focus();

  useImperativeHandle(ref, () => ({
    focus: () =>
      focusBox(
        Math.max(
          0,
          digits.findIndex((digit) => !digit),
        ),
      ),
  }));

  /** Writes `typed` from box `from` onwards and moves focus after the last digit written. */
  const fill = (from: number, typed: string) => {
    const next = [...digits];
    const chars = typed.slice(0, EMAIL_CODE_LENGTH - from).split('');
    chars.forEach((char, offset) => (next[from + offset] = char));
    onChange(next);
    focusBox(from + chars.length);
  };

  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault();
      const next = [...digits];
      next[index - 1] = '';
      onChange(next);
      focusBox(index - 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusBox(index + 1);
    }
  };

  const handlePaste = (index: number) => (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = onlyDigits(event.clipboardData.getData('text'));
    event.preventDefault();
    if (pasted) fill(index, pasted);
  };

  return (
    <fieldset aria-describedby={describedBy} className="min-w-0">
      <legend className="sr-only">Verification code</legend>
      <div className="flex gap-2 sm:gap-2.5">
        {digits.map((digit, index) => (
          <input
            // The boxes never move, so the index is a stable key.
            key={index}
            ref={(element) => {
              boxes.current[index] = element;
            }}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            aria-label={`Digit ${index + 1} of ${EMAIL_CODE_LENGTH}`}
            aria-invalid={invalid ? true : undefined}
            disabled={disabled}
            value={digit}
            onChange={(event) => {
              const typed = onlyDigits(event.target.value);
              if (!typed) {
                const next = [...digits];
                next[index] = '';
                onChange(next);
                return;
              }
              // A box that already held a digit gets the new one, which is typed last.
              fill(index, digit && typed.length === 2 ? typed.replace(digit, '') || typed : typed);
            }}
            onKeyDown={handleKeyDown(index)}
            onPaste={handlePaste(index)}
            onFocus={(event) => event.target.select()}
            className="h-[58px] w-full min-w-0 flex-1 rounded-input border-[1.5px] border-input-border bg-input text-center text-[22px] font-bold text-foreground transition-colors duration-150 disabled:opacity-50 aria-invalid:border-danger"
          />
        ))}
      </div>
    </fieldset>
  );
}
