'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { loadZxcvbn, type PasswordCheck } from './loadZxcvbn';

const BARS = 4;
const SYMBOL = /[^A-Za-z0-9\s]/;

interface Strength {
  bars: number;
  tone: 'weak' | 'good';
  message: string;
}

/**
 * zxcvbn score (0-4) to the hint. The mockup shows "Good" with two of four bars. Only a hint:
 * the API enforces the length and the breached-password list.
 */
export function describeStrength(password: string, score: number): Strength {
  if (score <= 1) {
    return {
      bars: 1,
      tone: 'weak',
      message: 'Weak. Try a longer password or a few unrelated words.',
    };
  }
  if (score === 2) {
    return {
      bars: 2,
      tone: 'good',
      message: SYMBOL.test(password)
        ? 'Good. A few more characters make it stronger.'
        : 'Good. Add a symbol to make it stronger.',
    };
  }
  if (score === 3) return { bars: 3, tone: 'good', message: 'Strong.' };
  return { bars: 4, tone: 'good', message: 'Very strong.' };
}

interface PasswordStrengthProps {
  id: string;
  password: string;
  /** Name and email, so a password made of them scores low. */
  userInputs: string[];
}

export function PasswordStrength({ id, password, userInputs }: PasswordStrengthProps) {
  const [check, setCheck] = useState<PasswordCheck | null>(null);

  useEffect(() => {
    if (!password || check) return;
    let active = true;
    void loadZxcvbn().then((loaded) => active && setCheck(() => loaded));
    return () => {
      active = false;
    };
  }, [password, check]);

  const strength =
    password && check ? describeStrength(password, check(password, userInputs).score) : null;

  return (
    <div id={id} aria-live="polite" className={cn(!strength && 'sr-only')}>
      {strength && (
        <>
          <div aria-hidden="true" className="mt-2 flex gap-1">
            {Array.from({ length: BARS }, (_, index) => (
              <span
                key={index}
                className={cn(
                  'h-1 flex-1 rounded-full',
                  index >= strength.bars
                    ? 'bg-track'
                    : strength.tone === 'weak'
                      ? 'bg-danger'
                      : 'bg-success',
                )}
              />
            ))}
          </div>
          <p className="mt-1.5 text-meta text-muted-foreground">{strength.message}</p>
        </>
      )}
    </div>
  );
}
