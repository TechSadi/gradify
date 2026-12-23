import { z } from 'zod';
import { ZodValidationPipe } from './zodValidation.pipe';

/** A 1-based page number in the path, as a number. */
export const pageParam = new ZodValidationPipe(
  z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .transform(Number),
);
