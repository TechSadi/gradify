import { z } from 'zod';

/** Text with an upper limit. May be empty. */
export const limitedText = (maxLength: number) =>
  z.string().trim().max(maxLength, `Use ${maxLength} characters or fewer.`);

/** Optional text: sending an empty string or null clears it. */
export const clearableText = (maxLength: number) =>
  limitedText(maxLength)
    .transform((value) => value || null)
    .nullable();
