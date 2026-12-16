import { z } from 'zod';

/** Postgres can't store NUL characters. Text pasted from a PDF may hold them. */
export const hasNoNul = (value: string) => !value.includes('\0');
export const NUL_MESSAGE = 'This text has a hidden character that can’t be saved. Type it again.';

/** Text with an upper limit. May be empty. */
export const limitedText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength, `Use ${maxLength} characters or fewer.`)
    .refine(hasNoNul, NUL_MESSAGE);

/** Optional text: sending an empty string or null clears it. */
export const clearableText = (maxLength: number) =>
  limitedText(maxLength)
    .transform((value) => value || null)
    .nullable();
